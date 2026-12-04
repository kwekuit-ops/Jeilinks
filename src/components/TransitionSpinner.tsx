import { cn } from "@/lib/utils";

interface TransitionSpinnerProps {
  label?: string;
  className?: string;
}

export function TransitionSpinner({
  label = "Loading...",
  className,
}: TransitionSpinnerProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={label}
      className={cn(
        "fixed inset-0 z-[1000] flex items-center justify-center bg-background/60 backdrop-blur-sm animate-spinner-overlay",
        className
      )}
    >
      <div className="flex flex-col items-center gap-3.5 rounded-3xl border border-border/80 bg-card/90 px-8 py-6 shadow-2xl shadow-primary/10 backdrop-blur-md animate-spinner-badge">
        {/* Dual-ring branded spinner */}
        <div className="relative flex h-14 w-14 items-center justify-center">
          {/* Ambient glow */}
          <div
            aria-hidden="true"
            className="absolute inset-0 rounded-full bg-primary/15 blur-md animate-pulse"
          />

          {/* Outer clockwise ring */}
          <div
            aria-hidden="true"
            className="absolute inset-0 rounded-full border-[3px] border-primary/15 border-t-primary border-r-primary/60 animate-spin"
          />

          {/* Inner counter-clockwise ring */}
          <div
            aria-hidden="true"
            className="absolute inset-2 rounded-full border-[3px] border-primary/10 border-b-primary/90 border-l-primary/40 animate-spin-reverse"
          />

          {/* Pulsing center core */}
          <div
            aria-hidden="true"
            className="h-2.5 w-2.5 rounded-full bg-primary animate-pulse shadow-[0_0_12px_rgba(37,99,235,0.65)]"
          />
        </div>

        {/* Branded label */}
        <div className="flex flex-col items-center gap-0.5">
          <span className="text-sm font-black tracking-tighter text-primary font-outfit">
            JEI<span className="text-foreground">LINKS</span>
          </span>
          <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">
            {label}
          </span>
        </div>
      </div>
    </div>
  );
}
