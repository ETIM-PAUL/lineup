import Link from "next/link";

type Variant = "primary" | "quiet" | "danger";

const base =
  "inline-flex items-center justify-center gap-2 px-5 py-3 font-display text-xl font-bold leading-none transition-colors disabled:cursor-not-allowed disabled:opacity-40";
const variants: Record<Variant, string> = {
  // The lamp. The only amber surface on any screen should be the one thing to do next.
  primary: "bg-tungsten text-wall hover:bg-[#ffc95f] active:bg-[#e8a92a]",
  quiet: "bg-high text-bone hover:bg-line active:bg-line",
  danger: "bg-tape text-wall hover:bg-[#f27d67]",
};

export function Button({
  variant = "primary",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return <button className={`${base} ${variants[variant]} ${className}`} {...props} />;
}

export function ButtonLink({
  href,
  variant = "primary",
  className = "",
  children,
}: {
  href: string;
  variant?: Variant;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Link href={href} className={`${base} ${variants[variant]} ${className}`}>
      {children}
    </Link>
  );
}
