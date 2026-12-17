import Form from "next/form";

import { Input } from "./ui/input";
import { Label } from "./ui/label";

export function AuthForm({
  action,
  children,
  defaultEmail = "",
  labels,
  emailPlaceholder = "user@acme.com",
  passwordAutoComplete = "current-password",
}: {
  action: NonNullable<
    string | ((formData: FormData) => void | Promise<void>) | undefined
  >;
  children: React.ReactNode;
  defaultEmail?: string;
  labels?: { email: string; password: string };
  emailPlaceholder?: string;
  passwordAutoComplete?: "current-password" | "new-password";
}) {
  const emailLabel = labels?.email ?? "Email Address";
  const passwordLabel = labels?.password ?? "Password";

  return (
    <Form action={action} className="flex flex-col gap-4 px-5 sm:px-16">
      <div className="flex flex-col gap-2">
        <Label
          className="font-normal text-zinc-600 dark:text-zinc-400"
          htmlFor="email"
        >
          {emailLabel}
        </Label>

        <Input
          autoComplete="email"
          autoFocus
          className="bg-muted h-12 text-base md:h-11 md:text-sm"
          defaultValue={defaultEmail}
          dir="ltr"
          id="email"
          inputMode="email"
          name="email"
          placeholder={emailPlaceholder}
          required
          type="email"
        />
      </div>

      <div className="flex flex-col gap-2">
        <Label
          className="font-normal text-zinc-600 dark:text-zinc-400"
          htmlFor="password"
        >
          {passwordLabel}
        </Label>

        <Input
          autoComplete={passwordAutoComplete}
          className="bg-muted h-12 text-base md:h-11 md:text-sm"
          dir="ltr"
          id="password"
          name="password"
          required
          type="password"
        />
      </div>

      {children}
    </Form>
  );
}
