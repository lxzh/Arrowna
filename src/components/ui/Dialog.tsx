import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  celebration,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  // Keep effects in the same portal as the dialog in fullscreen mode.
  celebration?: { artwork: ReactNode; backdrop: ReactNode };
  children: ReactNode;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal
        container={document.fullscreenElement as HTMLElement | null}
      >
        <DialogPrimitive.Overlay
          className="dialog-backdrop"
          data-victory={!!celebration}
        >
          {celebration?.backdrop}
        </DialogPrimitive.Overlay>
        <DialogPrimitive.Content
          className="dialog-content"
          data-victory={!!celebration}
        >
          {celebration?.artwork}
          <DialogPrimitive.Title className="dialog-title">
            {title}
          </DialogPrimitive.Title>
          <DialogPrimitive.Description className="dialog-description">
            {description}
          </DialogPrimitive.Description>
          {children}
          <DialogPrimitive.Close
            className="dialog-close icon-button"
            aria-label="关闭"
          >
            <X size={19} />
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
