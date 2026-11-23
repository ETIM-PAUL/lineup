import type { Metadata } from "next";
import { MyProfile } from "@/components/MyProfile";

export const metadata: Metadata = { title: "My record | Lineup" };

export default function ProfilePage() {
  return <MyProfile />;
}
