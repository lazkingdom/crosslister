import { AuthForm } from "@/components/AuthForm";
import { signup } from "../actions";

export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return <AuthForm mode="signup" action={signup} next={next} />;
}
