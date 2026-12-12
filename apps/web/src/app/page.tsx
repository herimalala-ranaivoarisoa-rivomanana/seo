import { redirect } from "next/navigation";

/** Landing route: authenticated users land on the dashboard, others on login. */
export default function HomePage(): never {
  redirect("/dashboard");
}
