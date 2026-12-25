import type { ReactNode } from "react";

/** A template is new on every page, so the fields come in again between sign-in, sign-up and reset. */
export default function LoginTemplate({ children }: { children: ReactNode }) {
  return <div className="login-fields w-full max-w-[360px]">{children}</div>;
}
