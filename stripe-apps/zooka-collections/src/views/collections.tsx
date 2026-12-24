import type { ExtensionContextValue } from "@stripe/ui-extension-sdk/context";
import {
  createHttpClient,
  STRIPE_API_KEY,
} from "@stripe/ui-extension-sdk/http_client";
import {
  Banner,
  Box,
  Button,
  ContextView,
  Divider,
  Inline,
  List,
  ListItem,
  Spinner,
  TextArea,
} from "@stripe/ui-extension-sdk/ui";
import React from "react";
import { ErrorBoundary, type FallbackProps } from "react-error-boundary";
import Stripe from "stripe";
import {
  draftFollowUp,
  draftReminder,
  dueSoonReason,
  type InvoiceLike,
  type Lang,
  type RankedInvoice,
  rankDueSoon,
  rankOverdue,
  type UpcomingInvoice,
} from "../lib/rank";

const stripe = new Stripe(STRIPE_API_KEY, {
  httpClient: createHttpClient(),
  apiVersion: "2024-06-20" as Stripe.LatestApiVersion,
});

const T = {
  ar: {
    title: "زوكا للتحصيل",
    sub: "الفواتير المتأخرة اللي تتابعها النهارده",
    none: "مفيش فواتير متأخرة. شغل ممتاز!",
    error: "تعذّر قراءة الفواتير",
    draft: "مسودة المتابعة (راجعها قبل الإرسال)",
    lang: "English",
    readOnly: "التطبيق بيقرأ الفواتير بس، ومش بيبعت أي رسالة أو يغيّر أي حاجة.",
    overdue: "متأخرة: تابعها النهارده",
    soon: "تستحق خلال 7 أيام: ذكّر بلطف",
    noneSoon: "مفيش فواتير مستحقة قريبًا.",
  },
  en: {
    title: "ZOOKA Collections",
    sub: "Overdue invoices to follow up today",
    none: "No overdue invoices. Nice work!",
    error: "Couldn't read invoices",
    draft: "Follow-up draft (review before sending)",
    lang: "العربية",
    readOnly: "Read-only: this app never sends messages or changes anything.",
    overdue: "Overdue: follow up today",
    soon: "Due within 7 days: send a friendly reminder",
    noneSoon: "Nothing due in the next 7 days.",
  },
};

const CollectionsInner = (_props: ExtensionContextValue) => {
  // ZOOKA leads with Arabic; the toggle switches to English for the session.
  const initial: Lang = "ar";
  const [lang, setLang] = React.useState<Lang>(initial);
  const [items, setItems] = React.useState<RankedInvoice[] | null>(null);
  const [soon, setSoon] = React.useState<UpcomingInvoice[]>([]);
  const [failed, setFailed] = React.useState(false);
  const [selected, setSelected] = React.useState<string | null>(null);
  const t = T[lang];

  React.useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const rows: InvoiceLike[] = [];
        for await (const inv of stripe.invoices.list({
          status: "open",
          limit: 100,
          expand: ["data.customer"],
        })) {
          const customer =
            typeof inv.customer === "object" &&
            inv.customer &&
            !("deleted" in inv.customer)
              ? inv.customer
              : null;
          rows.push({
            id: inv.id,
            number: inv.number,
            status: inv.status,
            amount_remaining: inv.amount_remaining,
            currency: inv.currency,
            due_date: inv.due_date,
            attempt_count: inv.attempt_count,
            customer_name: inv.customer_name ?? customer?.name ?? null,
            customer_email: inv.customer_email,
            hosted_invoice_url: inv.hosted_invoice_url,
          });
          if (rows.length >= 500) {
            break;
          }
        }
        const now = Math.floor(Date.now() / 1000);
        if (alive) {
          setItems(rankOverdue(rows, now));
          setSoon(rankDueSoon(rows, now));
        }
      } catch {
        if (alive) {
          setFailed(true);
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const current = React.useMemo(
    () => items?.find((i) => i.id === selected) ?? null,
    [items, selected]
  );
  const upcoming = React.useMemo(
    () => soon.find((i) => i.id === selected) ?? null,
    [soon, selected]
  );

  return (
    <ContextView
      actions={
        <Button
          onPress={() => setLang(lang === "ar" ? "en" : "ar")}
          size="small"
        >
          {t.lang}
        </Button>
      }
      description={t.sub}
      title={t.title}
    >
      <Box css={{ stack: "y", gap: "medium" }}>
        <Banner description={t.readOnly} type="default" />
        {failed && <Banner title={t.error} type="critical" />}
        {!failed && items === null && <Spinner />}
        {items && <Inline css={{ fontWeight: "semibold" }}>{t.overdue}</Inline>}
        {items && items.length === 0 && <Inline>{t.none}</Inline>}
        {items && items.length > 0 && (
          <List onAction={(id) => setSelected(String(id))}>
            {items.map((inv, index) => (
              <ListItem
                id={inv.id}
                key={inv.id}
                secondaryTitle={<Inline>{inv.reason[lang]}</Inline>}
                title={
                  <Inline>{`${index + 1}. ${inv.customer_name || inv.customer_email || inv.number || inv.id}`}</Inline>
                }
              />
            ))}
          </List>
        )}
        {current && (
          <>
            <Divider />
            <TextArea
              label={t.draft}
              readOnly
              rows={10}
              value={draftFollowUp(current, lang)}
            />
          </>
        )}
        {items && (
          <>
            <Divider />
            <Inline css={{ fontWeight: "semibold" }}>{t.soon}</Inline>
            {soon.length === 0 ? (
              <Inline>{t.noneSoon}</Inline>
            ) : (
              <List onAction={(id) => setSelected(String(id))}>
                {soon.map((inv) => (
                  <ListItem
                    id={inv.id}
                    key={inv.id}
                    secondaryTitle={<Inline>{dueSoonReason(inv, lang)}</Inline>}
                    title={
                      <Inline>
                        {inv.customer_name ||
                          inv.customer_email ||
                          inv.number ||
                          inv.id}
                      </Inline>
                    }
                  />
                ))}
              </List>
            )}
            {upcoming && (
              <TextArea
                label={t.draft}
                readOnly
                rows={8}
                value={draftReminder(upcoming, lang)}
              />
            )}
          </>
        )}
      </Box>
    </ContextView>
  );
};

/** Keep rendering failures inside the Stripe drawer. */
function CollectionsError({ error }: FallbackProps) {
  const message =
    error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return (
    <ContextView title="ZOOKA Collections">
      <Banner
        description={message.slice(0, 300)}
        title="خطأ داخلي / Internal error"
        type="critical"
      />
    </ContextView>
  );
}

const collections = (props: ExtensionContextValue) => (
  <ErrorBoundary FallbackComponent={CollectionsError}>
    <CollectionsInner {...props} />
  </ErrorBoundary>
);

export default collections;
