import { Logo } from "./logo";

export function Splash() {
  return (
    <div className="flex min-h-dvh items-center justify-center" role="status" aria-label="Loading">
      <div className="animate-pulse">
        <Logo />
      </div>
    </div>
  );
}
