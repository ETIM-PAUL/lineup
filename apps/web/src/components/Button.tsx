import Link from "next/link";

type Variant = "primary" | "quiet" | "danger";

const base =
  "inline-flex items-center justify-center gap-2 px-5 py-3 font-display text-xl font-bold leading-none transition-colors disabled:cursor-not-allowed disabled:opacity-45";
const variants: Record<Variant, string> = {
  primary: "bg-tungsten text-wall hover:bg-[#ffc95f]",
  quiet: "border border-line text-bone hover:border-bone",
  danger: "bg-tape text-wall hover:bg-[#f06a52]",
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
