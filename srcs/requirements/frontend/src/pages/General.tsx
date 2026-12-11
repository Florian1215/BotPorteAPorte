import Circonscriptions from "./Circonscriptions";
import Elections from "./Elections";
import Overview from "./Overview";

/** "Général" tab of the admin page: the progress of the canvassing, the current election, then the constituency. */
export default function General() {
  return (
    <div className="space-y-10">
      <Overview />
      <Elections />
      <Circonscriptions />
    </div>
  );
}
