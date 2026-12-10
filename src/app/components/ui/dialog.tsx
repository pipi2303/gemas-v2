"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { XIcon } from "lucide-react";

import { cn } from "./utils";
import { useDraggable } from "../../../lib/useDraggable";
import { getModalRootEl } from "../../../lib/modalRoot";

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({
  container,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" container={container ?? getModalRootEl()} {...props} />;
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay(
  {
    className,
    ...props
  }: React.ComponentProps<typeof DialogPrimitive.Overlay>,
  ref: React.ForwardedRef<HTMLDivElement>
) {
  return (
    <DialogPrimitive.Overlay
      ref={ref}
      data-slot="dialog-overlay"
      className={cn(
        "absolute inset-0 z-50 bg-black/50 pointer-events-auto",
        className,
      )}
      {...props}
    />
  );
}

const DialogOverlayWithRef = React.forwardRef(DialogOverlay);

function DialogContent({
  className,
  children,
  variant = "modal",
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & { variant?: "modal" | "sheet" }) {
  const { offset, onMouseDown } = useDraggable();
  if (variant === "sheet") {
    // LIHAT detail → sheet dari kiri area konten (lihat ui/side-sheet.tsx).
    return (
      <DialogPortal data-slot="dialog-portal">
        <DialogOverlayWithRef className="bg-[rgba(15,45,65,0.28)]" />
        <DialogPrimitive.Content
          data-slot="dialog-content"
          className={cn(
            "gs-dialog-sheet bg-background absolute top-0 left-0 bottom-0 z-50 flex flex-col gap-4 border-r p-6 shadow-[12px_0_32px_-12px_rgba(15,45,65,0.35)] pointer-events-auto overflow-y-auto",
            className,
            "w-[min(600px,100%)] max-w-full sm:max-w-[min(600px,100%)] max-h-none h-full rounded-none",
          )}
          {...props}
        >
          {children}
          <DialogPrimitive.Close className="absolute top-4 right-4 rounded-xs opacity-70 transition-opacity hover:opacity-100 [&_svg]:size-4">
            <XIcon />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPortal>
    );
  }
  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlayWithRef />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          "modal-resizable bg-background absolute top-[50%] left-[50%] z-50 grid w-full max-w-[calc(100%-2rem)] gap-4 rounded-lg border p-6 shadow-lg pointer-events-auto",
          className,
        )}
        style={{ transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px))` }}
        onMouseDown={(e) => { const r = e.currentTarget.getBoundingClientRect(); if (e.clientY - r.top <= 56) onMouseDown(e); }}
        {...props}
      >
        {children}
        <DialogPrimitive.Close className="ring-offset-background focus:ring-ring data-[state=open]:bg-accent data-[state=open]:text-muted-foreground absolute top-4 right-4 rounded-xs opacity-70 transition-opacity hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4">
          <XIcon />
          <span className="sr-only">Close</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2 text-center sm:text-left", className)}
      {...props}
    />
  );
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className,
      )}
      {...props}
    />
  );
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-lg leading-none font-semibold", className)}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-muted-foreground text-sm", className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
};