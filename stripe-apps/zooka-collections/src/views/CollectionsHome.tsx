import React, { useEffect, useMemo, useState } from "react";
import Stripe from "stripe";
import { createHttpClient, STRIPE_API_KEY } from "@stripe/ui-extension-sdk/http_client";
import type { ExtensionContextValue } from "@stripe/ui-extension-sdk/context";
import { Banner, Box, Button, ContextView, Divider, Inline, List, ListItem, Spinner, TextArea } from "@stripe/ui-extension-sdk/ui";
import { draftFollowUp, rankOverdue, type InvoiceLike, type Lang, type RankedInvoice } from "../lib/rank";

const stripe = new Stripe(STRIPE_API_KEY, { httpClient: createHttpClient(), apiVersion: "2024-06-20" as Stripe.LatestApiVersion });

const T = {
  ar: { title: "زوكا للتحصيل", sub: "الفواتير المتأخرة اللي تتابعها النهارده", none: "مفيش فواتير متأخرة. شغل ممتاز!", error: "تعذّر قراءة الفواتير", draft: "مسودة المتابعة (راجعها قبل الإرسال)", lang: "English", readOnly: "التطبيق بيقرأ الفواتير بس، ومش بيبعت أي رسالة أو يغيّر أي حاجة." },
  en: { title: "ZOOKA Collections", sub: "Overdue invoices to follow up today", none: "No overdue invoices. Nice work!", error: "Couldn't read invoices", draft: "Follow-up draft (review before sending)", lang: "العربية", readOnly: "Read-only: this app never sends messages or changes anything." },
};

const CollectionsHome = ({ userContext }: ExtensionContextValue) => {
  const initial: Lang = (userContext?.locale ?? "").toLowerCase().startsWith("ar") ? "ar" : "en";
  const [lang, setLang] = useState<Lang>(initial);
  const [items, setItems] = useState<RankedInvoice[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const t = T[lang];

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const rows: InvoiceLike[] = [];
        for await (const inv of stripe.invoices.list({ status: "open", limit: 100, expand: ["data.customer"] })) {
          const customer = typeof inv.customer === "object" && inv.customer && !("deleted" in inv.customer) ? inv.customer : null;
          rows.push({
            id: inv.id, number: inv.number, status: inv.status, amount_remaining: inv.amount_remaining,
            currency: inv.currency, due_date: inv.due_date, attempt_count: inv.attempt_count,
            customer_name: inv.customer_name ?? customer?.name ?? null, customer_email: inv.customer_email,
            hosted_invoice_url: inv.hosted_invoice_url,
          });
          if (rows.length >= 500) break;
        }
        if (alive) setItems(rankOverdue(rows, Math.floor(Date.now() / 1000)));
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => { alive = false; };
  }, []);

  const current = useMemo(() => items?.find((i) => i.id === selected) ?? null, [items, selected]);

  return (
    <ContextView title={t.title} description={t.sub}
      actions={<Button size="small" onPress={() => setLang(lang === "ar" ? "en" : "ar")}>{t.lang}</Button>}>
      <Box css={{ stack: "y", gap: "medium" }}>
        <Banner type="default" description={t.readOnly} />
        {failed && <Banner type="critical" title={t.error} />}
        {!failed && items === null && <Spinner />}
        {items && items.length === 0 && <Inline>{t.none}</Inline>}
        {items && items.length > 0 && (
          <List onAction={(id) => setSelected(String(id))}>
            {items.map((inv, index) => (
              <ListItem key={inv.id} id={inv.id}
                title={<Inline>{`${index + 1}. ${inv.customer_name || inv.customer_email || inv.number || inv.id}`}</Inline>}
                secondaryTitle={<Inline>{inv.reason[lang]}</Inline>} />
            ))}
          </List>
        )}
        {current && (
          <>
            <Divider />
            <TextArea label={t.draft} rows={10} value={draftFollowUp(current, lang)} readOnly />
          </>
        )}
      </Box>
    </ContextView>
  );
};

export default CollectionsHome;
