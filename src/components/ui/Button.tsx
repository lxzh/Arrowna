import { forwardRef, type ButtonHTMLAttributes } from "react";
import { clsx } from "clsx";
export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: "primary" | "secondary" | "ghost" | "danger";
  }
>(({ variant = "primary", className, ...props }, ref) => (
  <button
    ref={ref}
    className={clsx("button", `button-${variant}`, className)}
    {...props}
  />
));
Button.displayName = "Button";
