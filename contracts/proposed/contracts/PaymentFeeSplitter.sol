// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// =============================================================================
// PROPOSED — Part 3 · PaymentFeeSplitter (NOT deployed, NOT audited).
// =============================================================================
//
// Non-custodial pay-in router for EVM chains (BSC, Polygon, Arbitrum, Base).
// It never holds funds: an incoming payment is split atomically in one
// transaction — the merchant's share straight to the merchant wallet and the
// gateway fee straight to the admin fee wallet.
//
// Default split: 0.30% gateway fee (30 bps), merchant gets the remainder, so the
// two amounts always sum exactly to the gross (no rounding dust, ever).
// A "Free Tier" payment (backend-signed EIP-712 authorization) sends 100% to the
// merchant.
//
// ⚠️  UNaudited. This is a design artifact staged for independent review (XR-13).
//     It has not been tested against a chain or deployed. Do not use with real
//     funds. See docs/architecture/PART3_CONTRACTS_AND_CROSSCHAIN_SWAP.md.

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/**
 * @title PaymentFeeSplitter
 * @notice Non-custodial pay-in router that splits a payment between a merchant
 *         and the admin fee wallet, atomically, on arrival.
 * @dev The gateway fee is expressed in basis points and hard-capped at
 *      `MAX_GATEWAY_FEE_BPS`. A Free Tier payment is authorised by a backend
 *      EIP-712 signature and pays the merchant 100%.
 */
contract PaymentFeeSplitter is EIP712, ReentrancyGuard, Pausable, Ownable {
    using SafeERC20 for IERC20;

    /// @notice Hard cap on the gateway fee (1.00%). A signature/`onlyOwner`
    ///         change can never exceed this, so merchants are never rug-pulled.
    uint256 public constant MAX_GATEWAY_FEE_BPS = 100;

    /// @notice Current gateway fee in basis points (1 bp = 0.01%). Default 30 = 0.30%.
    uint256 public gatewayFeeBps = 30;

    /// @notice Destination of the gateway fee.
    address public adminFeeWallet;

    /// @notice Backend key that authorises Free Tier payments.
    address public backendSigner;

    /// @notice invoiceId => already used (guards Free Tier replay).
    mapping(bytes32 => bool) public usedInvoiceId;

    /// @dev A pay-in request, grouped to keep stack usage low.
    struct PayIn {
        bytes32 invoiceId;
        address merchant;
        address token; // address(0) for native coin
        uint256 amount;
        uint256 validUntil;
        bool freeTier;
    }

    /// @dev EIP-712 struct for a Free Tier pay-in authorization.
    bytes32 private constant PAYIN_AUTH_TYPEHASH = keccak256(
        "PayInAuth(bytes32 invoiceId,address merchant,address token,uint256 amount,uint256 validUntil,bool freeTier)"
    );

    event PaymentSplitExecuted(
        bytes32 indexed invoiceId,
        address indexed merchant,
        address indexed payer,
        address token,
        uint256 grossAmount,
        uint256 merchantAmount,
        uint256 gatewayFee,
        bool freeTier
    );
    event AdminFeeWalletUpdated(address indexed wallet);
    event BackendSignerUpdated(address indexed signer);
    event GatewayFeeBpsUpdated(uint256 bps);

    error ZeroAddress();
    error AmountZero();
    error FeeTooHigh(uint256 bps);
    error InvoiceAlreadyUsed(bytes32 invoiceId);
    error AuthExpired(uint256 validUntil);
    error BadSignature();
    error NativeTransferFailed();

    constructor(
        address adminFeeWallet_,
        address backendSigner_,
        address owner_
    ) EIP712("IgnisPayments", "1") Ownable(owner_) {
        if (adminFeeWallet_ == address(0) || backendSigner_ == address(0)) revert ZeroAddress();
        adminFeeWallet = adminFeeWallet_;
        backendSigner = backendSigner_;
    }

    /* =============================== pay-ins ============================== */

    /**
     * @notice Split a native-coin pay-in (BNB / POL / ETH) atomically.
     * @param invoiceId  Unique invoice id (bytes32).
     * @param merchant   Merchant wallet that receives its share.
     * @param validUntil Free Tier authorization expiry (unused when `freeTier` is false).
     * @param freeTier   When true, merchant receives 100% and `signature` is required.
     * @param signature  Backend EIP-712 signature (required only when `freeTier`).
     */
    function splitNative(
        bytes32 invoiceId,
        address merchant,
        uint256 validUntil,
        bool freeTier,
        bytes calldata signature
    ) external payable nonReentrant whenNotPaused {
        (uint256 merchantAmount, uint256 gatewayFee) = _authorize(
            PayIn(invoiceId, merchant, address(0), msg.value, validUntil, freeTier),
            signature
        );

        (bool ok, ) = payable(merchant).call{value: merchantAmount}("");
        if (!ok) revert NativeTransferFailed();
        if (gatewayFee > 0) {
            (ok, ) = payable(adminFeeWallet).call{value: gatewayFee}("");
            if (!ok) revert NativeTransferFailed();
        }

        emit PaymentSplitExecuted(
            invoiceId, merchant, msg.sender, address(0), msg.value, merchantAmount, gatewayFee, freeTier
        );
    }

    /**
     * @notice Split an ERC-20 pay-in (USDT / USDC) atomically.
     * @dev Pulls `amount` from the caller with `safeTransferFrom`, then forwards
     *      the merchant and gateway shares in the same transaction.
     */
    function splitERC20(
        address token,
        bytes32 invoiceId,
        address merchant,
        uint256 amount,
        uint256 validUntil,
        bool freeTier,
        bytes calldata signature
    ) external nonReentrant whenNotPaused {
        if (token == address(0)) revert ZeroAddress();
        (uint256 merchantAmount, uint256 gatewayFee) = _authorize(
            PayIn(invoiceId, merchant, token, amount, validUntil, freeTier),
            signature
        );

        IERC20(token).safeTransferFrom(msg.sender, merchant, merchantAmount);
        if (gatewayFee > 0) IERC20(token).safeTransferFrom(msg.sender, adminFeeWallet, gatewayFee);

        emit PaymentSplitExecuted(
            invoiceId, merchant, msg.sender, token, amount, merchantAmount, gatewayFee, freeTier
        );
    }

    /* ============================== internals ============================= */

    /// @dev Verifies authorization and returns the exact (merchant, fee) split.
    function _authorize(
        PayIn memory p,
        bytes calldata signature
    ) private returns (uint256 merchantAmount, uint256 gatewayFee) {
        if (p.merchant == address(0)) revert ZeroAddress();
        if (p.amount == 0) revert AmountZero();

        uint256 feeBps = gatewayFeeBps;
        if (p.freeTier) {
            if (p.validUntil < block.timestamp) revert AuthExpired(p.validUntil);
            if (usedInvoiceId[p.invoiceId]) revert InvoiceAlreadyUsed(p.invoiceId);

            bytes32 structHash = keccak256(
                abi.encode(
                    PAYIN_AUTH_TYPEHASH,
                    p.invoiceId,
                    p.merchant,
                    p.token,
                    p.amount,
                    p.validUntil,
                    p.freeTier
                )
            );
            (address signer, ECDSA.RecoverError err, ) = ECDSA.tryRecover(
                _hashTypedDataV4(structHash),
                signature
            );
            if (err != ECDSA.RecoverError.NoError || signer != backendSigner) revert BadSignature();

            usedInvoiceId[p.invoiceId] = true; // one free split per invoice
            feeBps = 0;
        }

        // fee = ceil(amount * bps / 10_000); merchant = amount - fee, so the two
        // parts always sum exactly to `amount`.
        gatewayFee = (p.amount * feeBps + 9_999) / 10_000;
        merchantAmount = p.amount - gatewayFee;
    }

    /* =============================== admin =============================== */

    function setAdminFeeWallet(address wallet) external onlyOwner {
        if (wallet == address(0)) revert ZeroAddress();
        adminFeeWallet = wallet;
        emit AdminFeeWalletUpdated(wallet);
    }

    function setBackendSigner(address signer) external onlyOwner {
        if (signer == address(0)) revert ZeroAddress();
        backendSigner = signer;
        emit BackendSignerUpdated(signer);
    }

    function setGatewayFeeBps(uint256 bps) external onlyOwner {
        if (bps > MAX_GATEWAY_FEE_BPS) revert FeeTooHigh(bps);
        gatewayFeeBps = bps;
        emit GatewayFeeBpsUpdated(bps);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    /// @notice Rescue tokens accidentally sent to the contract. This contract is
    ///         non-custodial and should normally hold nothing.
    function rescueToken(IERC20 token, address to) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        uint256 bal = token.balanceOf(address(this));
        if (bal > 0) token.safeTransfer(to, bal);
    }

    /// @notice EIP-712 hash a client can sign for a Free Tier pay-in.
    function hashPayInAuth(
        bytes32 invoiceId,
        address merchant,
        address token,
        uint256 amount,
        uint256 validUntil,
        bool freeTier
    ) external view returns (bytes32) {
        PayIn memory p = PayIn(invoiceId, merchant, token, amount, validUntil, freeTier);
        return
            _hashTypedDataV4(
                keccak256(
                    abi.encode(
                        PAYIN_AUTH_TYPEHASH,
                        p.invoiceId,
                        p.merchant,
                        p.token,
                        p.amount,
                        p.validUntil,
                        p.freeTier
                    )
                )
            );
    }
}
