import * as React from 'react'
import { cn } from 'cn'
import { Dialog as DialogPrimitive } from 'radix-ui'

import { Button } from '@/components/ui/button'
import { XIcon } from 'lucide-react'

/** Once a dialog closes, what it was about is gone. It keeps its last content while it fades out. */
const LastContent = React.memo(
  function LastContent({ children }: { open: boolean; children: React.ReactNode }) {
    return children
  },
  (_, next) => !next.open
)

/** Render it all the time and change `open`. A dialog that is taken away can't fade out. */
function Dialog({
  open,
  children,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root> & { open: boolean }) {
  return (
    <DialogPrimitive.Root data-slot="dialog" open={open} {...props}>
      <LastContent open={open}>{children}</LastContent>
    </DialogPrimitive.Root>
  )
}

function DialogPortal({ ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({ ...props }: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        // One layer below the dialog: it can be added to the page after it.
        'fixed inset-0 isolate z-49 bg-black/45 duration-100 data-open:animate-in data-open:fade-in-0 data-closed:duration-150 data-closed:animate-out data-closed:fade-out-0',
        className
      )}
      {...props}
    />
  )
}

/** The space kept above and below a dialog, as a share of the window: see max-h-[92dvh]. */
const EDGE = 0.04

/**
 * Opens a dialog in the middle of the window and then holds its top edge, so that nothing slides
 * away under the pointer when a choice makes it taller or shorter. It only moves up to fit.
 */
function holdTopEdge(content: HTMLDivElement | null): (() => void) | undefined {
  if (!content) return undefined
  let top = Infinity
  const place = (): void => {
    const room = window.innerHeight - content.offsetHeight
    const middle = room / 2
    top =
      top === Infinity ? middle : Math.min(top, Math.max(middle, room - window.innerHeight * EDGE))
    content.style.top = `${Math.round(top)}px`
  }
  const center = (): void => {
    top = Infinity
    place()
  }
  const observer = new ResizeObserver(place)
  place()
  observer.observe(content)
  window.addEventListener('resize', center)
  return () => {
    observer.disconnect()
    window.removeEventListener('resize', center)
  }
}

function DialogContent({
  className,
  children,
  panel,
  showCloseButton = true,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  /** What the dialog shows. Another panel opens like a new dialog, over the same backdrop. */
  panel?: string
  showCloseButton?: boolean
}) {
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        key={panel}
        ref={holdTopEdge}
        data-slot="dialog-content"
        data-panel={panel}
        className={cn(
          'fixed left-1/2 z-50 grid w-full grid-cols-[minmax(0,1fr)] max-w-[calc(100%-2rem)] -translate-x-1/2 gap-6 rounded-2xl p-6 text-sm text-popover-foreground duration-100 outline-none sm:max-w-[480px] data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:pointer-events-none! data-closed:duration-150 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95',
          className
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close data-slot="dialog-close" asChild>
            <Button variant="ghost" className="absolute top-3 right-3" size="icon-sm">
              <XIcon />
              <span className="sr-only">Close</span>
            </Button>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div data-slot="dialog-header" className={cn('flex flex-col gap-2', className)} {...props} />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<'div'> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        'flex flex-col-reverse gap-2 border-t border-foreground/10 pt-5 sm:flex-row sm:justify-end',
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline">Close</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn('font-heading text-base leading-none font-medium', className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        'text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground',
        className
      )}
      {...props}
    />
  )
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
  DialogTitle
}
