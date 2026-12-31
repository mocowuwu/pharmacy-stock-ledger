import { redirect } from "next/navigation";
import { requireSession } from "@/lib/dal/session";
import { myMenu } from "./(clinic)/_ui/my-menu";

/** Where signing in leads, and every address a person may not open: the first icon in their own menu bar. */
export default async function Home() {
  redirect((await myMenu(await requireSession())).home);
}
