import type { Metadata } from "next";
import { ConnectFromLink } from "@/components/code/connect-folder";

export const metadata: Metadata = { title: "Connect a folder | Atlas Code" };

export default function ConnectPage() {
  return <ConnectFromLink />;
}
