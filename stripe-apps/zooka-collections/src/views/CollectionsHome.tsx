import React, { useEffect, useMemo, useState } from "react";
import Stripe from "stripe";
import { createHttpClient, STRIPE_API_KEY } from "@stripe/ui-extension-sdk/http_client";
import type { ExtensionContextValue } from "@stripe/ui-extension-sdk/context";
import { Banner, Box, Button, ContextView, Divider, Inline, List, ListItem, Spinner, TextArea } from "@stripe/ui-extension-sdk/ui";
import { draftFollowUp, draftReminder, dueSoonReason, rankDueSoon, rankOverdue, type InvoiceLike, type Lang, type RankedInvoice, type UpcomingInvoice } from "../lib/rank";

const stripe = new Stripe(STRIPE_API_KEY, { httpClient: createHttpClient(), apiVersion: "2024-06-20" as Stripe.LatestApiVersion });

const T = {
  ar: { title: "زوكا للتحصيل", sub: "الفواتير المتأخرة اللي تتابعها النهارده", none: "مفيش فواتير متأخرة. شغل ممتاز!", error: "تعذّر قراءة الفواتير", draft: "مسودة المتابعة (راجعها قبل الإرسال)", lang: "English", readOnly: "التطبيق بيقرأ الفواتير بس، ومش بيبعت أي رسالة أو يغيّر أي حاجة.", overdue: "متأخرة: تابعها النهارده", soon: "تستحق خلال 7 أيام: ذكّر بلطف", noneSoon: "مفيش فواتير مستحقة قريبًا." },
  en: { title: "ZOOKA Collections", sub: "Overdue invoices to follow up today", none: "No overdue invoices. Nice work!", error: "Couldn't read invoices", draft: "Follow-up draft (review before sending)", lang: "العربية", readOnly: "Read-only: this app never sends messages or changes anything.", overdue: "Overdue: follow up today", soon: "Due within 7 days: send a friendly reminder", noneSoon: "Nothing due in the next 7 days." },
};

const CollectionsInner = ({ userContext }: ExtensionContextValue) => {
  // ZOOKA leads with Arabic; the toggle switches to English for the session.
  const initial: Lang = "ar";
  const [lang, setLang] = useState<Lang>(initial);
  const [items, setItems] = useState<RankedInvoice[] | null>(null);
  const [soon, setSoon] = useState<UpcomingInvoice[]>([]);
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
        const now = Math.floor(Date.now() / 1000);
        if (alive) { setItems(rankOverdue(rows, now)); setSoon(rankDueSoon(rows, now)); }
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => { alive = false; };
  }, []);

  const current = useMemo(() => items?.find((i) => i.id === selected) ?? null, [items, selected]);
  const upcoming = useMemo(() => soon.find((i) => i.id === selected) ?? null, [soon, selected]);

  return (
    <ContextView title={t.title} description={t.sub}
      actions={<Button size="small" onPress={() => setLang(lang === "ar" ? "en" : "ar")}>{t.lang}</Button>}>
      <Box css={{ stack: "y", gap: "medium" }}>
        <Banner type="default" description={t.readOnly} />
        {failed && <Banner type="critical" title={t.error} />}
        {!failed && items === null && <Spinner />}
        {items && <Inline css={{ fontWeight: "semibold" }}>{t.overdue}</Inline>}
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
        {items && (
          <>
            <Divider />
            <Inline css={{ fontWeight: "semibold" }}>{t.soon}</Inline>
            {soon.length === 0 ? <Inline>{t.noneSoon}</Inline> : (
              <List onAction={(id) => setSelected(String(id))}>
                {soon.map((inv) => (
                  <ListItem key={inv.id} id={inv.id}
                    title={<Inline>{inv.customer_name || inv.customer_email || inv.number || inv.id}</Inline>}
                    secondaryTitle={<Inline>{dueSoonReason(inv, lang)}</Inline>} />
                ))}
              </List>
            )}
            {upcoming && <TextArea label={t.draft} rows={8} value={draftReminder(upcoming, lang)} readOnly />}
          </>
        )}
      </Box>
    </ContextView>
  );
};

/** Shows the real error inside the drawer instead of Stripe's generic crash screen. */
class Guard extends React.Component<{ children: React.ReactNode }, { message: string | null }> {
  state = { message: null as string | null };
  static getDerivedStateFromError(error: unknown) {
    return { message: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }
  render() {
    if (this.state.message) {
      return (
        <ContextView title="ZOOKA Collections">
          <Banner type="critical" title="خطأ داخلي / Internal error" description={this.state.message.slice(0, 300)} />
        </ContextView>
      );
    }
    return this.props.children;
  }
}

const CollectionsHome = (props: ExtensionContextValue) => (
  <Guard>
    <CollectionsInner {...props} />
  </Guard>
);

export default CollectionsHome;
