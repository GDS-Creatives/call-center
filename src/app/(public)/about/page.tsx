import type { Metadata } from "next";
import AboutClient from "./about-client";

export const metadata: Metadata = {
  title: "About — Coverage Calls",
  description:
    "Coverage Calls replaces brittle SIP softphones with browser-based WebRTC calling — real-time routing, recording and campaign tracking for insurance agencies, agents and publishers.",
};

export default function AboutPage() {
  return <AboutClient />;
}
