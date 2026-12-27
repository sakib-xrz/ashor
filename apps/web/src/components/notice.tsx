import { ApiError } from "@/lib/api";
import { Button } from "./ui/button";

/** One shape for every "nothing to show" moment: what happened, and what to do next. */
export function Notice({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="max-w-xl py-10" role="status">
      <h2>{title}</h2>
      {children && <div className="mt-2 text-muted-foreground">{children}</div>}
      {action && <div className="mt-5 flex flex-wrap gap-3">{action}</div>}
    </div>
  );
}

export function LoadError({ error, retry, what }: { error: Error; retry: () => void; what: string }) {
  const isMissing = error instanceof ApiError && error.status === 404;
  if (isMissing) return <Notice title={`This ${what} does not exist`}>Check the link, or start again from the home page.</Notice>;
  return (
    <Notice title={`The ${what} did not load`} action={<Button onClick={retry}>Try again</Button>}>
      {error.message}
    </Notice>
  );
}
