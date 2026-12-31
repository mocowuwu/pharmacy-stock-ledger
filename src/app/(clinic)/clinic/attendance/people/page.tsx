import { redirect } from "next/navigation";

/** People live under their clinic now; old links and bookmarks land there. */
export default async function PeoplePage() {
  redirect("/clinic/attendance/places");
}
