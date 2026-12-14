import { AuthForm } from "@/components/AuthForm";
import { login } from "../actions";

export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return <AuthForm mode="login" action={login} next={next} />;
}
