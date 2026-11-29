// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// =============================================================================
// PROPOSED — Part 3 · BatchPayoutRouter (NOT deployed, NOT audited).
// =============================================================================
//
// Multi-recipient payout router for EVM chains. A merchant can pay many
// recipients with ERC-20 or native coin in a single transaction, with the flat
// per-recipient gateway fee routed to the admin fee wallet in the same call.
//
// Two ERC-20 modes:
//   * self   — the merchant calls directly and funds via ERC-20 allowance.
//   * relayer— an authorized relayer calls on the merchant's behalf, but only
//              against an EIP-712 authorization signed by the merchant, so a
//              relayer can never move funds the merchant did not authorise.
// Native payouts are funded by the caller (msg.value) and are atomic.
//
// ⚠️  UNaudited. Design artifact staged for independent review (XR-13). Not
//     compiled, not tested on-chain, not deployed. See
//     docs/architecture/PART3_CONTRACTS_AND_CROSSCHAIN_SWAP.md.

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Address} from "@openzeppelin/contracts/utils/Address.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/**
 * @title BatchPayoutRouter
 * @notice Executes multi-recipient ERC-20 / native payouts in one transaction and
 *         routes the flat per-recipient gateway fee to the admin fee wallet.
 */
contract BatchPayoutRouter is EIP712, ReentrancyGuard, Pausable, Ownable {
    using SafeERC20 for IERC20;

    /// @notice Upper bound on recipients per call (matches the API's 500 limit).
    uint256 public constant MAX_RECIPIENTS = 500;

    /// @notice Destination of the per-recipient gateway fee.
    address public adminFeeWallet;

    /// @notice address => allowed to relay on merchants' behalf.
    mapping(address => bool) public isRelayer;

    /// @notice batchId => already executed (relayer replay guard).
    mapping(bytes32 => bool) public usedBatch;

    bytes32 private constant BATCH_AUTH_TYPEHASH = keccak256(
        "BatchAuth(bytes32 batchId,address merchant,address token,bytes32 recipientsHash,uint256 totalPrincipal,uint256 feePerRecipient,uint256 validUntil)"
    );

    event BatchPayoutExecuted(
        bytes32 indexed batchId,
        address indexed merchant,
        address indexed token,
        uint256 recipientCount,
        uint256 totalPrincipal,
        uint256 totalGatewayFee,
        address relayer
    );
    event AdminFeeWalletUpdated(address indexed wallet);
    event RelayerUpdated(address indexed relayer, bool allowed);

    error ZeroAddress();
    error EmptyBatch();
    error LengthMismatch();
    error TooManyRecipients(uint256 count);
    error NotRelayer(address caller);
    error BatchAlreadyUsed(bytes32 batchId);
    error AuthExpired(uint256 validUntil);
    error BadSignature();
    error NativeAmountMismatch(uint256 sent, uint256 required);

    constructor(address adminFeeWallet_, address owner_) EIP712("IgnisPayments", "1") Ownable(owner_) {
        if (adminFeeWallet_ == address(0)) revert ZeroAddress();
        adminFeeWallet = adminFeeWallet_;
    }

    /* ============================ ERC-20 self ============================= */

    /**
     * @notice Merchant pays many ERC-20 recipients. The router pulls principal +
     *         flat fee from `msg.sender` (requires an allowance).
     * @param token            ERC-20 to pay out.
     * @param recipients       Destination addresses.
     * @param amounts          Principal per recipient (base units).
     * @param feePerRecipient  Flat gateway fee per recipient (base units), sent to the admin wallet.
     */
    function payoutERC20(
        address token,
        address[] calldata recipients,
        uint256[] calldata amounts,
        uint256 feePerRecipient
    ) external nonReentrant whenNotPaused {
        _validate(recipients, amounts);
        uint256 totalPrincipal = _sum(amounts);
        uint256 totalFee = feePerRecipient * recipients.length;

        _transferMany(IERC20(token), msg.sender, recipients, amounts);
        if (totalFee > 0) IERC20(token).safeTransferFrom(msg.sender, adminFeeWallet, totalFee);

        emit BatchPayoutExecuted(
            0, msg.sender, token, recipients.length, totalPrincipal, totalFee, msg.sender
        );
    }

    /* =========================== ERC-20 relayer =========================== */

    /// @notice Fields a merchant signs to authorize a relayer ERC-20 batch.
    struct Batch {
        bytes32 batchId;
        address merchant;
        address token;
        uint256 feePerRecipient;
        uint256 validUntil;
    }

    /**
     * @notice An authorized relayer executes a merchant-authorised ERC-20 batch.
     * @dev The merchant must have approved this router for at least
     *      `totalPrincipal + feePerRecipient * recipients.length`.
     */
    function payoutERC20ByRelayer(
        Batch calldata batch,
        address[] calldata recipients,
        uint256[] calldata amounts,
        bytes calldata signature
    ) external nonReentrant whenNotPaused {
        if (!isRelayer[msg.sender]) revert NotRelayer(msg.sender);
        if (batch.merchant == address(0) || batch.token == address(0)) revert ZeroAddress();
        if (usedBatch[batch.batchId]) revert BatchAlreadyUsed(batch.batchId);
        if (batch.validUntil < block.timestamp) revert AuthExpired(batch.validUntil);
        _validate(recipients, amounts);

        uint256 totalPrincipal = _sum(amounts);
        _verifyBatch(batch, recipients, amounts, totalPrincipal, signature);
        usedBatch[batch.batchId] = true;

        uint256 totalFee = batch.feePerRecipient * recipients.length;
        _transferMany(IERC20(batch.token), batch.merchant, recipients, amounts);
        if (totalFee > 0) IERC20(batch.token).safeTransferFrom(batch.merchant, adminFeeWallet, totalFee);

        emit BatchPayoutExecuted(
            batch.batchId,
            batch.merchant,
            batch.token,
            recipients.length,
            totalPrincipal,
            totalFee,
            msg.sender
        );
    }

    /// @dev EIP-712 check that `batch` was signed by its merchant over these exact arrays.
    function _verifyBatch(
        Batch calldata batch,
        address[] calldata recipients,
        uint256[] calldata amounts,
        uint256 totalPrincipal,
        bytes calldata signature
    ) private view {
        bytes32 structHash = keccak256(
            abi.encode(
                BATCH_AUTH_TYPEHASH,
                batch.batchId,
                batch.merchant,
                batch.token,
                _recipientsHash(recipients, amounts),
                totalPrincipal,
                batch.feePerRecipient,
                batch.validUntil
            )
        );
        (address signer, ECDSA.RecoverError err, ) = ECDSA.tryRecover(
            _hashTypedDataV4(structHash),
            signature
        );
        if (err != ECDSA.RecoverError.NoError || signer != batch.merchant) revert BadSignature();
    }

    /* ============================== native =============================== */

    /**
     * @notice Pay many recipients in native coin. `msg.value` must equal the sum
     *         of principal plus the flat per-recipient fee; the fee goes to the
     *         admin wallet.
     */
    function payoutNative(
        address[] calldata recipients,
        uint256[] calldata amounts,
        uint256 feePerRecipient
    ) external payable nonReentrant whenNotPaused {
        _validate(recipients, amounts);
        uint256 totalPrincipal = _sum(amounts);
        uint256 totalFee = feePerRecipient * recipients.length;
        uint256 required = totalPrincipal + totalFee;
        if (msg.value != required) revert NativeAmountMismatch(msg.value, required);

        for (uint256 i; i < recipients.length; ++i) {
            Address.sendValue(payable(recipients[i]), amounts[i]);
        }
        if (totalFee > 0) Address.sendValue(payable(adminFeeWallet), totalFee);

        emit BatchPayoutExecuted(
            0, msg.sender, address(0), recipients.length, totalPrincipal, totalFee, msg.sender
        );
    }

    /* ============================= internals ============================= */

    function _validate(address[] calldata recipients, uint256[] calldata amounts) private pure {
        uint256 n = recipients.length;
        if (n == 0) revert EmptyBatch();
        if (n != amounts.length) revert LengthMismatch();
        if (n > MAX_RECIPIENTS) revert TooManyRecipients(n);
    }

    function _sum(uint256[] calldata amounts) private pure returns (uint256 total) {
        for (uint256 i; i < amounts.length; ++i) {
            total += amounts[i];
        }
    }

    function _transferMany(
        IERC20 token,
        address from,
        address[] calldata recipients,
        uint256[] calldata amounts
    ) private {
        for (uint256 i; i < recipients.length; ++i) {
            if (recipients[i] == address(0)) revert ZeroAddress();
            if (amounts[i] > 0) token.safeTransferFrom(from, recipients[i], amounts[i]);
        }
    }

    /// @dev Binds the exact recipient/amount arrays into the signed authorization.
    function _recipientsHash(
        address[] calldata recipients,
        uint256[] calldata amounts
    ) private pure returns (bytes32) {
        return keccak256(abi.encode(recipients, amounts));
    }

    /* =============================== admin =============================== */

    function setAdminFeeWallet(address wallet) external onlyOwner {
        if (wallet == address(0)) revert ZeroAddress();
        adminFeeWallet = wallet;
        emit AdminFeeWalletUpdated(wallet);
    }

    function setRelayer(address relayer, bool allowed) external onlyOwner {
        if (relayer == address(0)) revert ZeroAddress();
        isRelayer[relayer] = allowed;
        emit RelayerUpdated(relayer, allowed);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    /// @notice Rescue ERC-20 tokens accidentally sent to the contract.
    function rescueToken(IERC20 token, address to) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        uint256 bal = token.balanceOf(address(this));
        if (bal > 0) token.safeTransfer(to, bal);
    }

    /// @notice Rescue native coin accidentally sent to the contract.
    function rescueNative(address to) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        uint256 bal = address(this).balance;
        if (bal > 0) Address.sendValue(payable(to), bal);
    }

    /// @notice EIP-712 hash a merchant signs to authorize a relayer batch.
    function hashBatchAuth(
        bytes32 batchId,
        address merchant,
        address token,
        address[] calldata recipients,
        uint256[] calldata amounts,
        uint256 feePerRecipient,
        uint256 validUntil
    ) external view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(
                BATCH_AUTH_TYPEHASH,
                batchId,
                merchant,
                token,
                _recipientsHash(recipients, amounts),
                _sum(amounts),
                feePerRecipient,
                validUntil
            )
        );
        return _hashTypedDataV4(structHash);
    }
}
