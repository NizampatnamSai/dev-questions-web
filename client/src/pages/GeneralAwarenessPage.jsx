import GeneralAwareness from "../components/ga/GeneralAwareness";

// General Awareness on its own page (it is also a tab of IBPS PO Prep), so it
// can be opened directly — including offline and signed out, from the copy
// saved on this device.
export default function GeneralAwarenessPage() {
  return <GeneralAwareness examLabel="bank exams" />;
}
