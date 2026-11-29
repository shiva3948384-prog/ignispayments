import { notFound, redirect } from "next/navigation";

import { isAdmin } from "@/lib/admin-auth";
import { getPostById, type BlogPost } from "@/lib/blog";
import { BlogEditor } from "../editor";

export const dynamic = "force-dynamic";
export const metadata = { title: "Edit post · Admin", robots: { index: false } };

export default async function EditBlogPostPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  if (!(await isAdmin())) redirect("/admin/login");

  const { id } = await params;
  let post: BlogPost | null = null;
  try {
    post = await getPostById(id);
  } catch {
    post = null;
  }
  if (!post) notFound();

  return <BlogEditor post={post} />;
}