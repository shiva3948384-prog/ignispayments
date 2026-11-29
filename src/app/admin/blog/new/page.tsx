import { redirect } from "next/navigation";

import { isAdmin } from "@/lib/admin-auth";
import { BlogEditor } from "../editor";

export const dynamic = "force-dynamic";
export const metadata = { title: "New post · Admin", robots: { index: false } };

export default async function NewBlogPostPage() {
  if (!(await isAdmin())) redirect("/admin/login");
  return <BlogEditor post={null} />;
}