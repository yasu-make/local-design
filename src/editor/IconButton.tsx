import type { ButtonHTMLAttributes, ReactNode } from "react";

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  shortcut?: string;
  active?: boolean;
  children: ReactNode;
}

export function IconButton({
  label,
  shortcut,
  active,
  className = "",
  children,
  type = "button",
  ...rest
}: Props) {
  const tooltip = shortcut ? `${label} (${shortcut})` : label;
  return (
    <button
      type={type}
      className={`icon-btn ${active ? "active" : ""} ${className}`.trim()}
      aria-label={label}
      aria-pressed={active}
      data-tooltip={tooltip}
      {...rest}
    >
      {children}
    </button>
  );
}
