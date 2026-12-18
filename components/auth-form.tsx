import Form from "next/form";

import { Input } from "./ui/input";
import { Label } from "./ui/label";

export function AuthForm({
  action,
  children,
  defaultEmail = "",
  factorLang,
  labels,
  emailPlaceholder = "user@acme.com",
  passwordAutoComplete = "current-password",
}: {
  action: NonNullable<
    string | ((formData: FormData) => void | Promise<void>) | undefined
  >;
  children: React.ReactNode;
  defaultEmail?: string;
  factorLang?: "ar" | "en";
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

      {factorLang && (
        <details className="text-sm">
          <summary className="cursor-pointer py-2">
            {factorLang === "ar"
              ? "رمز التحقق بخطوتين إذا كان مفعّلًا"
              : "Two-step code if enabled"}
          </summary>
          <label>
            {factorLang === "ar"
              ? "رمز التطبيق أو رمز الاسترداد الذي يلغي التحقق بخطوتين"
              : "Authenticator code or recovery code (resets two-step verification)"}
            <input
              autoComplete="one-time-code"
              className="block w-full rounded-md border bg-transparent p-2"
              dir="ltr"
              maxLength={32}
              name="factorCode"
              type="password"
            />
          </label>
        </details>
      )}
      {children}
    </Form>
  );
}
