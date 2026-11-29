import { Loader } from "@/components/loader";

// Segment-level loading UI: shown in the dashboard main area while a route's
// server data is fetched, so navigation shows the animated brand instead of a
// blank panel or "Loading..." text.
export default function DashboardLoading() {
  return (
    <div className="dash-loading">
      <Loader size={30} label="Loading dashboard" />
    </div>
  );
}