"use client";

import { Cable } from "lucide-react";
import { useState } from "react";
import { useBilling } from "@/components/billing-provider";
import { SmartConnectCenter } from "@/components/smart-connect/smart-connect-center";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

/**
 * The Connectors button in the chat header. It opens Smart Connect for this chat, so connecting or
 * repairing a provider keeps the request in progress and resumes it on return.
 */
export function ConnectorStatusPanel({ chatId }: { chatId: string }) {
  const { lang } = useBilling();
  const ar = lang === "ar";
  const label = ar ? "الموصلات" : "Connectors";
  const [open, setOpen] = useState(false);
  return (
    <Sheet onOpenChange={setOpen} open={open}>
      <SheetTrigger asChild>
        <Button
          className="min-h-11 min-w-11 shrink-0 gap-1.5 px-2 md:min-h-8 md:min-w-8"
          data-testid="connector-status-trigger"
          title={label}
          variant="outline"
        >
          <Cable aria-hidden="true" className="size-4" />
          <span className="sr-only sm:not-sr-only">{label}</span>
        </Button>
      </SheetTrigger>
      <SheetContent
        className="w-full overflow-y-auto sm:max-w-md"
        side={ar ? "left" : "right"}
      >
        <SheetHeader>
          <SheetTitle>{ar ? "مركز الاتصال الذكي" : "Smart Connect"}</SheetTitle>
          <SheetDescription>
            {ar
              ? "هنا اتصالات حساباتك أنت. «مُتحقق» تعني أن قراءة حية نجحت الآن. بعد موافقتك على الربط نعود لهذه المحادثة لمتابعة طلبك؛ وتبقى موافقات التنفيذ مطلوبة."
              : "These are your own account connections. Verified means a live read succeeded just now. After you authorize a connection, return here to continue your request; action approvals are still required."}
          </SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-6">
          {open && <SmartConnectCenter chatId={chatId} />}
        </div>
      </SheetContent>
    </Sheet>
  );
}
