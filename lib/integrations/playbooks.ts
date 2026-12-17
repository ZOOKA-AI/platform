import "server-only";

import type { TokenProviderId } from "@/lib/integrations/token-providers";

/**
 * The connection playbook for every provider in the catalog: what the account
 * needs before it can be connected, where the credential is created, and how we
 * prove the connection works. It is written for any workspace, not for ours:
 * a tenant with no accounts yet follows the same steps from zero (create the
 * account, create the credential, paste it into the card, verify).
 */
export type PlaybookConnection =
  "oauth" | "token" | "agent_managed" | "blocked";

export interface PlaybookStep {
  en: string;
  ar: string;
}

export interface IntegrationPlaybook {
  providerId: string;
  /** False when our side still needs an owner-level secret before a tenant can connect. */
  selfServe: boolean;
  connection: PlaybookConnection;
  /** Card endpoint the pasted credential belongs to, when it differs from the id. */
  tokenProviderId?: TokenProviderId;
  credentialEn: string;
  credentialAr: string;
  prerequisites: PlaybookStep[];
  steps: PlaybookStep[];
  verifyEn: string;
  verifyAr: string;
  limitsEn?: string;
  limitsAr?: string;
  docsUrl?: string;
}

export const INTEGRATION_PLAYBOOKS: IntegrationPlaybook[] = [
  {
    providerId: "instagram",
    selfServe: true,
    connection: "token",
    tokenProviderId: "instagram",
    credentialEn: "Facebook Page access token (long-lived)",
    credentialAr: "توكن وصول لصفحة فيسبوك (طويل الأجل)",
    prerequisites: [
      {
        en: "An Instagram Business or Creator account (Personal accounts have no API).",
        ar: "حساب إنستغرام تجاري أو صانع محتوى (الحساب الشخصي بلا واجهة برمجية).",
      },
      {
        en: "A Facebook Page that the account is linked to, and admin rights on that page.",
        ar: "صفحة فيسبوك مرتبطة بالحساب، وصلاحية مدير على الصفحة.",
      },
      {
        en: "A Meta app with the Instagram Graph API product added.",
        ar: "تطبيق ميتا مضاف إليه منتج Instagram Graph API.",
      },
    ],
    steps: [
      {
        en: "In the Instagram app: Settings → Account type → switch to Business, then link it to the Facebook Page.",
        ar: "في تطبيق إنستغرام: الإعدادات → نوع الحساب → تحويله إلى تجاري، ثم ربطه بصفحة فيسبوك.",
      },
      {
        en: "In developers.facebook.com create an app (type Business), add Instagram Graph API, and request instagram_basic, instagram_content_publish, pages_show_list and pages_read_engagement.",
        ar: "في developers.facebook.com أنشئ تطبيقًا (نوع Business)، أضف Instagram Graph API، واطلب صلاحيات instagram_basic وinstagram_content_publish وpages_show_list وpages_read_engagement.",
      },
      {
        en: "Open Graph API Explorer, pick your app, grant the scopes, then exchange the short token for a long-lived one and take the Page token from GET /me/accounts.",
        ar: "افتح Graph API Explorer، اختر تطبيقك، امنح الصلاحيات، ثم استبدل التوكن القصير بآخر طويل الأجل وخُذ توكن الصفحة من GET /me/accounts.",
      },
      {
        en: "Paste that Page token into the Instagram card here.",
        ar: "الصق توكن الصفحة في كارت إنستغرام هنا.",
      },
    ],
    verifyEn:
      "We call GET /{ig-user} and report the handle, followers and media count.",
    verifyAr:
      "نستدعي GET /{ig-user} ونعرض اسم الحساب والمتابعين وعدد المنشورات.",
    limitsEn:
      "Publishing supports reels and single images; carousels and stories are not wired. The token must be a Page token, never a user token.",
    limitsAr:
      "النشر يدعم الريلز والصور المفردة؛ الكاروسيل والستوري غير مربوطين. التوكن يجب أن يكون توكن صفحة لا توكن مستخدم.",
    docsUrl: "https://developers.facebook.com/docs/instagram-platform",
  },
  {
    providerId: "meta",
    selfServe: true,
    connection: "token",
    tokenProviderId: "meta",
    credentialEn: "Facebook Page access token",
    credentialAr: "توكن وصول لصفحة فيسبوك",
    prerequisites: [
      {
        en: "A Facebook Page you are an admin of.",
        ar: "صفحة فيسبوك أنت مدير عليها.",
      },
      {
        en: "A Meta app with the Pages API product.",
        ar: "تطبيق ميتا مضاف إليه منتج Pages API.",
      },
    ],
    steps: [
      {
        en: "developers.facebook.com → Create app (Business) → add Pages API.",
        ar: "developers.facebook.com → إنشاء تطبيق (Business) → إضافة Pages API.",
      },
      {
        en: "Request pages_show_list, pages_read_engagement and pages_manage_posts.",
        ar: "اطلب pages_show_list وpages_read_engagement وpages_manage_posts.",
      },
      {
        en: "Take the Page token from GET /me/accounts and paste it into the Facebook card.",
        ar: "خُذ توكن الصفحة من GET /me/accounts والصقه في كارت فيسبوك.",
      },
    ],
    verifyEn:
      "We read GET /{page-id} and return the page name and follower count.",
    verifyAr: "نقرأ GET /{page-id} ونعيد اسم الصفحة وعدد المتابعين.",
    limitsEn:
      "Without pages_read_user_content we cannot read reactions or comments; publishing is text-only posts.",
    limitsAr:
      "بدون pages_read_user_content لا نقرأ التفاعل والتعليقات؛ والنشر منشورات نصية فقط.",
    docsUrl: "https://developers.facebook.com/docs/pages-api",
  },
  {
    providerId: "linkedin",
    selfServe: true,
    connection: "token",
    tokenProviderId: "linkedin",
    credentialEn: "LinkedIn member access token",
    credentialAr: "توكن وصول عضو لينكدإن",
    prerequisites: [
      {
        en: "A Developer Portal app associated with your LinkedIn Company Page.",
        ar: "تطبيق في بوابة المطورين مرتبط بصفحة شركتك على لينكدإن.",
      },
      {
        en: "The products 'Sign In with LinkedIn using OpenID Connect' and 'Share on LinkedIn' added to it.",
        ar: "إضافة منتجي «Sign In with LinkedIn using OpenID Connect» و«Share on LinkedIn».",
      },
    ],
    steps: [
      {
        en: "Create the app, have a Company Page super admin verify the association, then add both products.",
        ar: "أنشئ التطبيق، واطلب من المدير الرئيسي لصفحة الشركة توثيق الربط، ثم أضف المنتجين.",
      },
      {
        en: "In the Developer Portal Token Generator, select the app and member authorization. Use openid, profile, email and w_member_social.",
        ar: "في أداة إنشاء توكن في بوابة المطورين، اختر التطبيق وتفويض العضو. اختر openid وprofile وemail وw_member_social.",
      },
      {
        en: "Approve access on LinkedIn and paste the access token into the LinkedIn connection settings in ZOOKA.",
        ar: "وافق على الوصول في لينكدإن، ثم الصق توكن الوصول في إعدادات ربط لينكدإن داخل زوكا.",
      },
    ],
    verifyEn: "We call /v2/userinfo and return the member name and email.",
    verifyAr: "نستدعي /v2/userinfo ونعيد اسم العضو وبريده.",
    limitsEn:
      "Member tokens live about 60 days and are not refreshed automatically; reconnect when reads start failing. Company-page posting needs an organization URN.",
    limitsAr:
      "توكن العضو يعيش نحو 60 يومًا ولا يُجدَّد تلقائيًا؛ أعد الربط عند بدء الفشل. النشر على صفحة شركة يحتاج معرّف المؤسسة.",
    docsUrl: "https://www.linkedin.com/help/linkedin/answer/a526048",
  },
  {
    providerId: "snapchat",
    selfServe: true,
    connection: "token",
    tokenProviderId: "snapchat",
    credentialEn: "Snapchat Marketing API access token",
    credentialAr: "توكن وصول Snapchat Marketing API",
    prerequisites: [
      {
        en: "A Snap Business organization and an ad account, with access to an Organization Admin for app setup.",
        ar: "مؤسسة وحساب إعلاني في سناب للأعمال، ومدير للمؤسسة يتولى إعداد التطبيق.",
      },
      {
        en: "A Marketing API OAuth app in Snap Business Manager.",
        ar: "تطبيق OAuth لواجهة Marketing API في مدير أعمال سناب.",
      },
    ],
    steps: [
      {
        en: "In business.snapchat.com create the organization and ad account.",
        ar: "في business.snapchat.com أنشئ المؤسسة والحساب الإعلاني.",
      },
      {
        en: "As an Organization Admin, open Business Details in Snap Business Manager and create an OAuth app.",
        ar: "بصلاحية مدير المؤسسة، افتح «تفاصيل النشاط التجاري» (Business Details) في مدير أعمال سناب وأنشئ تطبيق OAuth.",
      },
      {
        en: "Use the authorization-code flow with snapchat-marketing-api. Paste the resulting access token in ZOOKA's Snapchat connection settings.",
        ar: "استخدم مسار رمز التفويض بصلاحية snapchat-marketing-api. الصق توكن الوصول الناتج في إعدادات ربط سناب شات داخل زوكا.",
      },
    ],
    verifyEn:
      "We call GET /v1/me/organizations and return the organization name.",
    verifyAr: "نستدعي GET /v1/me/organizations ونعيد اسم المؤسسة.",
    limitsEn:
      "Access tokens expire in about an hour. Automatic renewal requires a refresh token and a matching app configured in ZOOKA. Otherwise, reconnect with a fresh token.",
    limitsAr:
      "ينتهي توكن الوصول بعد نحو ساعة. يتطلب التجديد التلقائي توكن تجديد وإعداد التطبيق المطابق داخل زوكا. في غير ذلك، أعد الربط بتوكن جديد.",
    docsUrl: "https://developers.snap.com/marketing-api/Ads-API/authentication",
  },
  {
    providerId: "telegram_ads",
    selfServe: true,
    connection: "token",
    tokenProviderId: "telegram_ads",
    credentialEn: "Telegram Ads API token",
    credentialAr: "توكن Telegram Ads API",
    prerequisites: [
      {
        en: "A Telegram ad account at ads.telegram.org (topics must be approved).",
        ar: "حساب إعلاني على ads.telegram.org (ويجب اعتماد المواضيع).",
      },
    ],
    steps: [
      {
        en: "Open ads.telegram.org, finish the account setup, and make sure there is a funded balance.",
        ar: "افتح ads.telegram.org، أكمل إعداد الحساب، وتأكد من وجود رصيد ممول.",
      },
      {
        en: "Account settings → API token → create and copy it.",
        ar: "إعدادات الحساب → API token → أنشئه وانسخه.",
      },
      {
        en: "Paste it into the Telegram Ads card here.",
        ar: "الصقه في كارت تيليجرام أدز هنا.",
      },
    ],
    verifyEn: "We call getCurrentAccount and return the budget and currency.",
    verifyAr: "نستدعي getCurrentAccount ونعيد الميزانية والعملة.",
    limitsEn: "Reads only: account, budgets and ad list. No campaign creation.",
    limitsAr: "قراءة فقط: الحساب والميزانيات وقائمة الإعلانات. لا إنشاء حملات.",
    docsUrl: "https://ads.telegram.org/docs/api",
  },
  {
    providerId: "telegram_bot",
    selfServe: true,
    connection: "token",
    tokenProviderId: "telegram_bot",
    credentialEn: "Bot token from @BotFather",
    credentialAr: "توكن البوت من @BotFather",
    prerequisites: [
      {
        en: "A Telegram account.",
        ar: "حساب تيليجرام.",
      },
    ],
    steps: [
      {
        en: "In Telegram open @BotFather → /newbot → name it, pick a username ending in 'bot'.",
        ar: "في تيليجرام افتح @BotFather → /newbot → سمّه واختر يوزر ينتهي بـbot.",
      },
      {
        en: "BotFather replies with the HTTP API token; copy it.",
        ar: "يرد BotFather بتوكن HTTP API؛ انسخه.",
      },
      {
        en: "Paste it into the Telegram Bot card, then send your chat id to the agent so it can message you.",
        ar: "الصقه في كارت بوت تيليجرام، ثم أرسل معرّف محادثتك للوكيل ليتمكن من مراسلتك.",
      },
    ],
    verifyEn:
      "We call getMe and getWebhookInfo and return the bot handle and webhook.",
    verifyAr: "نستدعي getMe وgetWebhookInfo ونعيد اسم البوت والويب هوك.",
    limitsEn:
      "The bot can only message chats that started it. Sending needs the chat id.",
    limitsAr:
      "البوت يراسل المحادثات التي بدأته فقط، والإرسال يحتاج معرّف المحادثة.",
    docsUrl: "https://core.telegram.org/bots/api",
  },
  {
    providerId: "improvmx",
    selfServe: true,
    connection: "token",
    tokenProviderId: "improvmx",
    credentialEn: "ImprovMX API key",
    credentialAr: "مفتاح ImprovMX API",
    prerequisites: [
      {
        en: "A domain you control and an ImprovMX account.",
        ar: "نطاق تملكه وحساب ImprovMX.",
      },
    ],
    steps: [
      {
        en: "Add the domain in improvmx.com and copy the MX records it shows into your DNS provider.",
        ar: "أضف النطاق في improvmx.com وانسخ سجلات MX التي يعرضها إلى مزوّد الـDNS.",
      },
      {
        en: "Create aliases (and a catch-all) pointing to the destination mailbox.",
        ar: "أنشئ المرسلات (ومرسلًا عامًا) نحو صندوق البريد المقصود.",
      },
      {
        en: "Account → API → copy the key and paste it into the Email routing card.",
        ar: "الحساب → API → انسخ المفتاح والصقه في كارت توجيه البريد.",
      },
    ],
    verifyEn:
      "We call GET /v3/domains/ and return each domain with its aliases.",
    verifyAr: "نستدعي GET /v3/domains/ ونعيد كل نطاق ومرسلاته.",
    limitsEn:
      "Read only: domains and aliases. Creating aliases is not wired yet.",
    limitsAr: "قراءة فقط: النطاقات والمرسلات. إنشاء المرسلات غير مربوط بعد.",
    docsUrl: "https://improvmx.com/api",
  },
  {
    providerId: "google_ads",
    selfServe: true,
    connection: "token",
    tokenProviderId: "ryze",
    credentialEn: "Ryze refresh token (Google Ads access)",
    credentialAr: "توكن تجديد Ryze (وصول إعلانات جوجل)",
    prerequisites: [
      {
        en: "A Google Ads account (manager or standalone) you can sign in to.",
        ar: "حساب إعلانات جوجل (مدير أو مستقل) تستطيع الدخول عليه.",
      },
      {
        en: "A Ryze account, because the Google Ads API developer token is only issued after an approval we do not hold per tenant.",
        ar: "حساب Ryze، لأن developer token الخاصة بواجهة إعلانات جوجل تُمنح بعد موافقة لا نملكها لكل مساحة عمل.",
      },
    ],
    steps: [
      {
        en: "Sign in to get-ryze.ai and connect your Google Ads account inside Ryze.",
        ar: "سجّل الدخول إلى get-ryze.ai واربط حساب إعلانات جوجل داخل Ryze.",
      },
      {
        en: "Copy the Ryze refresh token from the connection settings.",
        ar: "انسخ توكن التجديد من إعدادات الاتصال في Ryze.",
      },
      {
        en: "Paste it into the Google Ads card here.",
        ar: "الصقه في كارت إعلانات جوجل هنا.",
      },
    ],
    verifyEn:
      "We refresh the token, open one MCP session and list the accessible customers with their names.",
    verifyAr:
      "نجدّد التوكن، ونفتح جلسة MCP واحدة، ونسرد الحسابات المتاحة بأسمائها.",
    limitsEn:
      "Read only: customers, account summary and GAQL queries that must start with SELECT. No campaign changes.",
    limitsAr:
      "قراءة فقط: الحسابات وملخص الأداء واستعلامات GAQL التي تبدأ بـSELECT. لا تعديل حملات.",
    docsUrl: "https://get-ryze.ai",
  },
  {
    providerId: "x",
    selfServe: true,
    connection: "token",
    tokenProviderId: "x",
    credentialEn: "X user access token",
    credentialAr: "توكن مستخدم X",
    prerequisites: [],
    steps: [
      {
        en: "Use an X user token with users.read and tweet.read. Paste it in the X connection form.",
        ar: "استخدم توكن مستخدم X بصلاحيتي users.read وtweet.read وأدخله في نموذج ربط X.",
      },
    ],
    verifyEn: "GET /2/users/me returns the connected user.",
    verifyAr: "يعيد ‎/2/users/me المستخدم المتصل.",
    limitsEn: "Posting requires a separate supported write path.",
    limitsAr: "يدعم هذا الموصل قراءة الحساب والمنشورات.",
    docsUrl: "https://developer.x.com/en/docs/authentication/oauth-2-0",
  },
  {
    providerId: "whatsapp",
    selfServe: true,
    connection: "token",
    tokenProviderId: "whatsapp",
    credentialEn:
      "PHONE_NUMBER_ID|TOKEN or PHONE_NUMBER_ID|TOKEN|WABA_ID for templates",
    credentialAr:
      "معرّف الرقم والتوكن بصيغة PHONE_NUMBER_ID|TOKEN وأضف ‎|WABA_ID للقوالب",
    prerequisites: [
      {
        en: "A Meta Business account verified for the business.",
        ar: "حساب ميتا للأعمال موثّق للشركة.",
      },
      {
        en: "A WhatsApp Business Account with an approved display name and a number.",
        ar: "حساب واتساب أعمال باسم عرض معتمد ورقم.",
      },
    ],
    steps: [
      {
        en: "In developers.facebook.com add the WhatsApp product to the app.",
        ar: "في developers.facebook.com أضف منتج WhatsApp إلى التطبيق.",
      },
      {
        en: "Link the WhatsApp Business Account and the phone number, then verify the number.",
        ar: "اربط حساب واتساب أعمال والرقم، ثم وثّق الرقم.",
      },
      {
        en: "Grant whatsapp_business_management to a system user assigned to the account. Paste the phone number ID and token in the secure connection form. Add the business account ID to read templates.",
        ar: "امنح مستخدم النظام المعيّن للحساب صلاحية whatsapp_business_management. أدخل معرّف الرقم والتوكن في نموذج الربط الآمن، وأضف معرّف حساب الأعمال لقراءة القوالب.",
      },
    ],
    verifyEn: "The Graph API returns the assigned phone number ID.",
    verifyAr: "تعيد واجهة Graph معرّف الرقم المسند.",
    limitsEn:
      "Workspace tools read the assigned phone number and templates. Messaging requires a separately configured webhook.",
    limitsAr:
      "تقرأ أدوات المساحة الرقم والقوالب. المراسلة تحتاج إعداد الويب هوك بشكل مستقل.",
    docsUrl: "https://developers.facebook.com/docs/whatsapp/cloud-api",
  },
  {
    providerId: "tiktok",
    selfServe: true,
    connection: "token",
    tokenProviderId: "tiktok",
    credentialEn: "TikTok user access token from Login Kit",
    credentialAr: "توكن وصول مستخدم تيك توك من Login Kit",
    prerequisites: [],
    steps: [
      {
        en: "Authorize your TikTok account for user.info.basic in Login Kit and paste the user access token in the TikTok connection form.",
        ar: "فوّض حساب تيك توك لصلاحية user.info.basic عبر Login Kit ثم أدخل توكن المستخدم في نموذج الربط.",
      },
    ],
    verifyEn: "GET /v2/user/info/ returns the connected user.",
    verifyAr: "تعيد واجهة معلومات المستخدم الحساب المتصل.",
    limitsEn:
      "Detailed profile statistics require user.info.profile and user.info.stats.",
    limitsAr:
      "تحتاج إحصاءات الملف التفصيلية صلاحيتي user.info.profile وuser.info.stats.",
    docsUrl:
      "https://developers.tiktok.com/doc/content-posting-api-get-started",
  },
  {
    providerId: "slack",
    selfServe: true,
    connection: "token",
    tokenProviderId: "slack",
    credentialEn: "Slack bot token (xoxb)",
    credentialAr: "توكن بوت سلاك (xoxb)",
    prerequisites: [
      {
        en: "A Slack workspace where you can install apps.",
        ar: "مساحة سلاك تستطيع تثبيت التطبيقات فيها.",
      },
    ],
    steps: [
      {
        en: "api.slack.com/apps → Create New App → From scratch → pick the workspace.",
        ar: "api.slack.com/apps → تطبيق جديد → من الصفر → اختر المساحة.",
      },
      {
        en: "OAuth & Permissions → add channels:read, team:read → Install to Workspace.",
        ar: "OAuth & Permissions → أضف channels:read وteam:read → التثبيت في المساحة.",
      },
      {
        en: "Copy the Bot User OAuth Token (xoxb-…) into the Slack card.",
        ar: "انسخ Bot User OAuth Token (xoxb-…) إلى كارت سلاك.",
      },
    ],
    verifyEn: "auth.test returns the bot name and team.",
    verifyAr: "auth.test يعيد اسم البوت والفريق.",
    limitsEn: "Read the team and its public channels.",
    limitsAr: "يمكن قراءة بيانات الفريق وقنواته العامة.",
    docsUrl: "https://api.slack.com/authentication/token-types",
  },
  {
    providerId: "notion",
    selfServe: true,
    connection: "token",
    tokenProviderId: "notion",
    credentialEn: "Notion internal integration secret",
    credentialAr: "سر تكامل نوشن الداخلي",
    prerequisites: [
      {
        en: "A Notion workspace where you are an admin.",
        ar: "مساحة نوشن أنت مدير عليها.",
      },
    ],
    steps: [
      {
        en: "notion.so/my-integrations → New integration → pick the workspace.",
        ar: "notion.so/my-integrations → تكامل جديد → اختر المساحة.",
      },
      {
        en: "Copy the internal integration secret and share the target pages with the integration.",
        ar: "انسخ السر الداخلي وشارك الصفحات المطلوبة مع التكامل.",
      },
      {
        en: "Paste the secret into the Notion card.",
        ar: "الصق السر في كارت نوشن.",
      },
    ],
    verifyEn: "GET /v1/users/me returns the bot and workspace name.",
    verifyAr: "GET /v1/users/me يعيد البوت واسم المساحة.",
    limitsEn: "Search pages shared with this integration.",
    limitsAr: "يمكن البحث في الصفحات المشاركة مع التكامل.",
    docsUrl: "https://developers.notion.com/docs/authorization",
  },
  {
    providerId: "twilio",
    selfServe: true,
    connection: "token",
    tokenProviderId: "twilio",
    credentialEn: "Twilio Account SID + Auth Token",
    credentialAr: "Twilio Account SID وAuth Token",
    prerequisites: [
      {
        en: "Access to the Twilio account settings.",
        ar: "صلاحية الوصول إلى إعدادات حساب تويلو.",
      },
    ],
    steps: [
      {
        en: "console.twilio.com → Account Info → copy Account SID and Auth Token.",
        ar: "console.twilio.com → معلومات الحساب → انسخ Account SID وAuth Token.",
      },
      {
        en: "Paste them into the Twilio card, separated by a colon.",
        ar: "الصقهما في كارت تويلو مفصولين بنقطتين.",
      },
    ],
    verifyEn: "GET /2010-04-01/Accounts/{sid}.json returns the account.",
    verifyAr: "GET /2010-04-01/Accounts/{sid}.json يعيد الحساب.",
    limitsEn: "Read the account and its phone numbers.",
    limitsAr: "يمكن قراءة الحساب والأرقام التابعة له.",
    docsUrl: "https://www.twilio.com/docs/usage/api",
  },
  {
    providerId: "shopify",
    selfServe: true,
    connection: "token",
    tokenProviderId: "shopify",
    credentialEn: "Shopify Admin API access token + store domain",
    credentialAr: "توكن Shopify Admin API ونطاق المتجر",
    prerequisites: [
      {
        en: "A Shopify store and permission to manage its installed app.",
        ar: "متجر شوبيفاي وصلاحية إدارة التطبيق المثبّت عليه.",
      },
    ],
    steps: [
      {
        en: "For an existing legacy app, open Shopify admin → Settings → Apps and sales channels → Develop apps. Select your installed app.",
        ar: "إذا كان لديك تطبيق قديم، افتح لوحة شوبيفاي ← الإعدادات ← التطبيقات وقنوات البيع ← تطوير التطبيقات، ثم اختر التطبيق المثبّت.",
      },
      {
        en: "Under API credentials, use the Admin API token with read_products and read_orders. Enter it and the store's myshopify.com domain in ZOOKA's Shopify connection settings.",
        ar: "من «بيانات اعتماد API»، استخدم توكن Admin API بصلاحيتي read_products وread_orders. أدخل التوكن ونطاق المتجر على myshopify.com في إعدادات ربط شوبيفاي داخل زوكا.",
      },
      {
        en: "For a new app, use the Shopify Dev Dashboard from your merchant or Partner account. Custom apps created on or after December 1, 2026 require expiring offline tokens. This manual connection does not renew them.",
        ar: "للتطبيق الجديد، استخدم لوحة مطوري شوبيفاي (Dev Dashboard) من حساب التاجر أو الشريك. منذ 1 ديسمبر 2026، تحتاج التطبيقات المخصّصة الجديدة إلى توكن وصول صالح لمدة محدودة للعمل في الخلفية. الربط اليدوي لا يجدّده.",
      },
    ],
    verifyEn:
      "Zooka verifies the store identity through Shopify's GraphQL Admin API.",
    verifyAr: "تتحقق زوكا من هوية المتجر عبر واجهة Shopify GraphQL Admin API.",
    limitsEn:
      "The connector lists products and counts orders within the permissions granted by Shopify.",
    limitsAr:
      "يعرض الموصل المنتجات ويعدّ الطلبات ضمن الصلاحيات التي يمنحها شوبيفاي.",
    docsUrl:
      "https://shopify.dev/docs/apps/build/dev-dashboard/create-apps-using-dev-dashboard",
  },
  {
    providerId: "cloudflare",
    selfServe: true,
    connection: "token",
    tokenProviderId: "cloudflare",
    credentialEn:
      "Cloudflare API token (scoped: Zone:Read, plus DNS:Edit if needed)",
    credentialAr: "توكن Cloudflare API (بنطاق Zone:Read وDNS:Edit عند الحاجة)",
    prerequisites: [
      {
        en: "A Cloudflare account with at least one zone (domain).",
        ar: "حساب كلاودفلير فيه نطاق واحد على الأقل.",
      },
    ],
    steps: [
      {
        en: "dash.cloudflare.com → My Profile → API Tokens → Create Token → use the 'Read all resources' template or a custom token with Zone:Read.",
        ar: "dash.cloudflare.com → الملف الشخصي → توكنات API → إنشاء توكن → استخدم قالب قراءة كل الموارد أو توكنًا مخصصًا بصلاحية Zone:Read.",
      },
      {
        en: "Restrict the token to the account and zones you actually want the agent to read.",
        ar: "قيّد التوكن على الحساب والنطاقات التي تريد أن يقرأها الوكيل فقط.",
      },
      {
        en: "Paste the token into the Cloudflare card here; we verify it against /user/tokens/verify before storing it.",
        ar: "الصق التوكن في كارت كلاودفلير هنا؛ نتحقق منه عبر /user/tokens/verify قبل حفظه.",
      },
    ],
    verifyEn:
      "We call /client/v4/user/tokens/verify and then list up to 20 zones.",
    verifyAr: "نستدعي /client/v4/user/tokens/verify ثم نسرد حتى 20 نطاقًا.",
    limitsEn:
      "Reads only: token status and zones. DNS record changes are not implemented.",
    limitsAr: "قراءة فقط: حالة التوكن والنطاقات. تعديل سجلات DNS غير منفّذ.",
    docsUrl:
      "https://developers.cloudflare.com/fundamentals/api/get-started/create-token/",
  },
  {
    providerId: "namecheap",
    selfServe: false,
    connection: "blocked",
    credentialEn: "Namecheap API user + key, with the egress IP allowlisted",
    credentialAr: "مستخدم ومفتاح Namecheap API مع السماح لعنوان IP الصادر",
    prerequisites: [
      {
        en: "API access enabled on the Namecheap account (Profile → Tools → Namecheap API Access).",
        ar: "تفعيل وصول API في حساب نيم تشيب (الملف → الأدوات → Namecheap API Access).",
      },
      {
        en: "This platform's egress IP added to the allowlist; Namecheap rejects every other IP with error 1011100.",
        ar: "إضافة عنوان IP الصادر للمنصة إلى قائمة السماح؛ نيم تشيب يرفض أي IP آخر بالخطأ 1011100.",
      },
    ],
    steps: [
      {
        en: "Enable API access and copy the API user and key.",
        ar: "فعّل وصول API وانسخ مستخدم API والمفتاح.",
      },
      {
        en: "Add the egress IP shown by our diagnostic to the allowlist in the same screen.",
        ar: "أضف عنوان IP الصادر الذي يعرضه تشخيصنا إلى قائمة السماح في نفس الشاشة.",
      },
      {
        en: "Until the IP is allowlisted the connector cannot answer at all, so the card stays closed instead of failing silently.",
        ar: "قبل السماح للـIP لا يستطيع الموصل الرد إطلاقًا، لذلك يبقى الكارت مغلقًا بدل الفشل الصامت.",
      },
    ],
    verifyEn:
      "namecheap.users.getBalances over HTTPS with the client IP sent explicitly.",
    verifyAr:
      "نداء namecheap.users.getBalances عبر HTTPS مع إرسال IP العميل صراحةً.",
    limitsEn: "Blocked by the IP allowlist today; reads only when it opens.",
    limitsAr: "محجوب بقائمة السماح اليوم؛ قراءة فقط عند فتحها.",
    docsUrl: "https://www.namecheap.com/support/api/",
  },
  {
    providerId: "gmail",
    selfServe: true,
    connection: "oauth",
    credentialEn: "Google OAuth (one click)",
    credentialAr: "تفويض جوجل (بضغطة)",
    prerequisites: [
      {
        en: "Nothing on your side: we hold the Google OAuth app.",
        ar: "لا شيء من جهتك: تطبيق OAuth عندنا.",
      },
    ],
    steps: [
      {
        en: "Press Connect on the Gmail card and pick the Google account.",
        ar: "اضغط ربط في كارت جيميل واختر حساب جوجل.",
      },
      {
        en: "Grant the read and send permissions on the Google consent screen.",
        ar: "امنح صلاحيات القراءة والإرسال في شاشة موافقة جوجل.",
      },
    ],
    verifyEn: "We read the profile from the token and list one inbox thread.",
    verifyAr: "نقرأ الملف من التوكن ونسرد سلسلة واحدة من البريد.",
  },
  {
    providerId: "google_drive",
    selfServe: true,
    connection: "oauth",
    credentialEn: "Google OAuth (one click)",
    credentialAr: "تفويض جوجل (بضغطة)",
    prerequisites: [
      {
        en: "Nothing on your side.",
        ar: "لا شيء من جهتك.",
      },
    ],
    steps: [
      {
        en: "Press Connect on the Google Drive card and approve the scopes.",
        ar: "اضغط ربط في كارت جوجل درايف ووافق على الصلاحيات.",
      },
    ],
    verifyEn: "We list your Drive files once.",
    verifyAr: "نسرد ملفات درايف مرة واحدة.",
  },
  {
    providerId: "google_calendar",
    selfServe: true,
    connection: "oauth",
    credentialEn: "Google OAuth (one click)",
    credentialAr: "تفويض جوجل (بضغطة)",
    prerequisites: [
      {
        en: "Nothing on your side.",
        ar: "لا شيء من جهتك.",
      },
    ],
    steps: [
      {
        en: "Press Connect on the Google Calendar card and approve the scope.",
        ar: "اضغط ربط في كارت جوجل كالندر ووافق على الصلاحية.",
      },
    ],
    verifyEn: "We read the primary calendar once.",
    verifyAr: "نقرأ التقويم الأساسي مرة واحدة.",
  },
  {
    providerId: "github",
    selfServe: true,
    connection: "token",
    credentialEn: "GitHub personal access token or OAuth",
    credentialAr: "توكن وصول شخصي لجيت هب أو OAuth",
    prerequisites: [
      {
        en: "A GitHub account.",
        ar: "حساب جيت هب.",
      },
    ],
    steps: [
      {
        en: "github.com/settings/tokens → Generate new token (classic) with repo and read:org.",
        ar: "github.com/settings/tokens → أنشئ توكنًا جديدًا (classic) بصلاحيتي repo وread:org.",
      },
      {
        en: "Paste it into the GitHub card.",
        ar: "الصقه في كارت جيت هب.",
      },
    ],
    verifyEn: "GET /user returns the login and name.",
    verifyAr: "GET /user يعيد اسم الدخول والاسم.",
    limitsEn:
      "Workflow files and Actions cannot be changed unless the token also carries the workflow scope.",
    limitsAr:
      "ملفات سير العمل وActions لا تتغير إلا إذا حمل التوكن صلاحية workflow أيضًا.",
  },
  {
    providerId: "vercel",
    selfServe: true,
    connection: "token",
    credentialEn: "Vercel access token",
    credentialAr: "توكن وصول فيرسل",
    prerequisites: [
      {
        en: "A Vercel account with access to the team.",
        ar: "حساب فيرسل بوصول إلى الفريق.",
      },
    ],
    steps: [
      {
        en: "vercel.com/account/tokens → Create token → scope it to the team.",
        ar: "vercel.com/account/tokens → إنشاء توكن → حدّده للفريق.",
      },
      {
        en: "Paste it into the Vercel card.",
        ar: "الصقه في كارت فيرسل.",
      },
    ],
    verifyEn: "GET /v2/user returns the account.",
    verifyAr: "GET /v2/user يعيد الحساب.",
  },
  {
    providerId: "supabase",
    selfServe: true,
    connection: "token",
    credentialEn: "Supabase personal access token",
    credentialAr: "توكن وصول شخصي لسوبا بيز",
    prerequisites: [
      {
        en: "A Supabase account with at least one organization.",
        ar: "حساب سوبا بيز فيه منظمة واحدة على الأقل.",
      },
    ],
    steps: [
      {
        en: "supabase.com/dashboard/account/tokens → generate a token.",
        ar: "supabase.com/dashboard/account/tokens → أنشئ توكنًا.",
      },
      {
        en: "Paste it into the Supabase card.",
        ar: "الصقه في كارت سوبا بيز.",
      },
    ],
    verifyEn: "GET /v1/organizations returns the organizations.",
    verifyAr: "GET /v1/organizations يعيد المنظمات.",
  },
  {
    providerId: "stripe",
    selfServe: true,
    connection: "token",
    tokenProviderId: "stripe",
    credentialEn: "Read-only restricted Stripe key",
    credentialAr: "مفتاح سترايب مقيّد للقراءة",
    prerequisites: [
      {
        en: "A Stripe account with the account activated.",
        ar: "حساب سترايب مفعّل.",
      },
    ],
    steps: [
      {
        en: "dashboard.stripe.com/apikeys → create a restricted key with read access.",
        ar: "dashboard.stripe.com/apikeys → أنشئ مفتاحًا مقيّدًا للقراءة.",
      },
      {
        en: "Paste it into the Stripe card.",
        ar: "الصقه في كارت سترايب.",
      },
    ],
    verifyEn: "GET /v1/account returns the account name and country.",
    verifyAr: "GET /v1/account يعيد اسم الحساب والدولة.",
    limitsEn:
      "Never paste a key with full write access for reads; use a restricted key and rotate it after disconnecting.",
    limitsAr:
      "لا تلصق مفتاحًا كامل الكتابة للقراءة؛ استخدم مفتاحًا مقيّدًا وبدّله بعد الفصل.",
  },
  {
    providerId: "n8n",
    selfServe: true,
    connection: "token",
    credentialEn: "n8n instance URL + API key",
    credentialAr: "رابط خادم n8n ومفتاح API",
    prerequisites: [
      {
        en: "A self-hosted or cloud n8n instance you can reach over HTTPS.",
        ar: "خادم n8n ذاتي أو سحابي يمكن الوصول إليه عبر HTTPS.",
      },
    ],
    steps: [
      {
        en: "In n8n: Settings → n8n API → create an API key.",
        ar: "في n8n: الإعدادات → n8n API → أنشئ مفتاحًا.",
      },
      {
        en: "Enter the instance URL and the key in the n8n card.",
        ar: "أدخل رابط الخادم والمفتاح في كارت n8n.",
      },
    ],
    verifyEn: "GET /api/v1/workflows returns one workflow.",
    verifyAr: "GET /api/v1/workflows يعيد سير عمل واحدًا.",
  },
  {
    providerId: "google_maps",
    selfServe: false,
    connection: "agent_managed",
    credentialEn: "Google Cloud Maps Platform API key (platform level)",
    credentialAr: "مفتاح Google Cloud Maps Platform (على مستوى المنصة)",
    prerequisites: [
      {
        en: "A Google Cloud project with billing enabled.",
        ar: "مشروع Google Cloud مفعّل الدفع فيه.",
      },
    ],
    steps: [
      {
        en: "In Google Cloud enable Maps JavaScript, Places and Geocoding APIs.",
        ar: "في Google Cloud فعّل Maps JavaScript وPlaces وGeocoding.",
      },
      {
        en: "Create an API key restricted to the domain and put it in the deployment environment.",
        ar: "أنشئ مفتاح API مقيّدًا بالنطاق وضعه في بيئة النشر.",
      },
    ],
    verifyEn: "We geocode one known address and compare the coordinates.",
    verifyAr: "نحوّل عنوانًا معروفًا إلى إحداثيات ونقارنها.",
    limitsEn: "Works through the agent, not a per-tenant card.",
    limitsAr: "يعمل عبر الوكيل لا بكارت لكل مساحة عمل.",
  },
  {
    providerId: "meta_ads",
    selfServe: true,
    connection: "token",
    credentialEn: "Marketing API access token + ad account id (TOKEN|act_…)",
    credentialAr: "توكن Marketing API ومعرّف الحساب الإعلاني (TOKEN|act_…)",
    prerequisites: [
      {
        en: "A Meta app with Marketing API access.",
        ar: "تطبيق ميتا بصلاحية Marketing API.",
      },
      {
        en: "A user or system-user token that holds ads_read and can see the ad account.",
        ar: "توكن مستخدم أو مستخدم نظام يحمل ads_read ويرى الحساب الإعلاني.",
      },
    ],
    steps: [
      {
        en: "developers.facebook.com → your app → Marketing API.",
        ar: "developers.facebook.com → تطبيقك → Marketing API.",
      },
      {
        en: "Mint a token with ads_read, then copy the account id act_… from Ads Manager.",
        ar: "أنشئ توكنًا بصلاحية ads_read ثم انسخ معرّف الحساب act_… من Ads Manager.",
      },
      {
        en: "Paste both into the card as TOKEN|act_…",
        ar: "الصق الاثنين في الكارت بصيغة TOKEN|act_…",
      },
    ],
    verifyEn: "GET /v21.0/me/adaccounts returns the ad account.",
    verifyAr: "GET /v21.0/me/adaccounts يعيد الحساب الإعلاني.",
    limitsEn:
      "Reads only: campaigns and last-7-day insights. Budgets and bids are excluded.",
    limitsAr:
      "قراءة فقط: الحملات وأداء آخر سبعة أيام. الميزانيات والمزايدات مستثناة.",
    docsUrl: "https://developers.facebook.com/docs/marketing-api/overview",
  },
  {
    providerId: "tiktok_ads",
    selfServe: true,
    connection: "token",
    credentialEn:
      "Business API access token + advertiser id (TOKEN|advertiser_id)",
    credentialAr: "توكن Business API ومعرّف المعلن (TOKEN|advertiser_id)",
    prerequisites: [
      {
        en: "A TikTok for Business developer app approved for the Business API.",
        ar: "تطبيق مطوّر TikTok for Business معتمد على Business API.",
      },
      {
        en: "An advertiser id from TikTok Ads Manager.",
        ar: "معرّف معلن من TikTok Ads Manager.",
      },
    ],
    steps: [
      {
        en: "developers.tiktok.com → create an app → add the Business API product.",
        ar: "developers.tiktok.com → أنشئ تطبيقًا → أضف منتج Business API.",
      },
      {
        en: "Authorize the advertiser and copy the access token.",
        ar: "فوّض المعلن وانسخ توكن الوصول.",
      },
      {
        en: "Paste token and advertiser id as TOKEN|advertiser_id",
        ar: "الصق التوكن والمعرّف بصيغة TOKEN|advertiser_id",
      },
    ],
    verifyEn: "GET /open_api/v1.3/advertiser/info/ returns the advertiser.",
    verifyAr: "GET /open_api/v1.3/advertiser/info/ يعيد المعلن.",
    limitsEn: "Reads only: advertiser profile and campaign list.",
    limitsAr: "قراءة فقط: بيانات المعلن وقائمة الحملات.",
    docsUrl: "https://business-api.tiktok.com/portal/docs",
  },
  {
    providerId: "snapchat_ads",
    selfServe: true,
    connection: "token",
    credentialEn:
      "Marketing API token + organization id (TOKEN|organization_id)",
    credentialAr: "توكن Marketing API ومعرّف المؤسسة (TOKEN|organization_id)",
    prerequisites: [
      {
        en: "A Snapchat Business account with a Marketing API OAuth app.",
        ar: "حساب Snapchat Business مع تطبيق OAuth لـMarketing API.",
      },
      {
        en: "The organization id from Ads Manager.",
        ar: "معرّف المؤسسة من Ads Manager.",
      },
    ],
    steps: [
      {
        en: "As an Organization Admin, open Business Details in Snap Business Manager and create an OAuth app.",
        ar: "بصلاحية مدير المؤسسة، افتح «تفاصيل النشاط التجاري» (Business Details) في مدير أعمال سناب وأنشئ تطبيق OAuth.",
      },
      {
        en: "Authorize and copy the access token.",
        ar: "فوّض وانسخ توكن الوصول.",
      },
      {
        en: "Paste token and organization id as TOKEN|organization_id",
        ar: "الصق التوكن والمعرّف بصيغة TOKEN|organization_id",
      },
    ],
    verifyEn: "GET /v1/me/organizations returns the organization.",
    verifyAr: "GET /v1/me/organizations يعيد المؤسسة.",
    limitsEn:
      "Reads only: organizations and ad accounts. Publishing is a separate allowlisted app.",
    limitsAr:
      "قراءة فقط: المؤسسات والحسابات الإعلانية. النشر تطبيق آخر يحتاج إدراجًا.",
    docsUrl: "https://developers.snap.com/marketing-api/Ads-API/authentication",
  },
  {
    providerId: "linkedin_ads",
    selfServe: true,
    connection: "token",
    credentialEn: "Access token + sponsored account id (TOKEN|account_id)",
    credentialAr: "توكن الوصول ومعرّف الحساب الإعلاني (TOKEN|account_id)",
    prerequisites: [
      {
        en: "A LinkedIn app with the Advertising API role.",
        ar: "تطبيق لينكدإن بدور Advertising API.",
      },
      {
        en: "The numeric sponsored account id from Campaign Manager.",
        ar: "معرّف الحساب الإعلاني الرقمي من Campaign Manager.",
      },
    ],
    steps: [
      {
        en: "developer portal → your app → request Advertising API access.",
        ar: "بوابة المطوّرين → تطبيقك → اطلب صلاحية Advertising API.",
      },
      {
        en: "Complete the OAuth flow and copy the access token.",
        ar: "أكمل تفويض OAuth وانسخ توكن الوصول.",
      },
      {
        en: "Paste token and account id as TOKEN|account_id",
        ar: "الصق التوكن والمعرّف بصيغة TOKEN|account_id",
      },
    ],
    verifyEn:
      "GET /rest/adAccounts?q=search with LinkedIn-Version 202411 returns the account.",
    verifyAr:
      "GET /rest/adAccounts?q=search مع LinkedIn-Version 202411 يعيد الحساب.",
    limitsEn: "Reads only: ad accounts and campaigns.",
    limitsAr: "قراءة فقط: الحسابات الإعلانية والحملات.",
    docsUrl: "https://learn.microsoft.com/en-us/linkedin/marketing/",
  },
  {
    providerId: "pinterest_ads",
    selfServe: true,
    connection: "token",
    credentialEn: "Access token + ad account id (TOKEN|ad_account_id)",
    credentialAr: "توكن الوصول ومعرّف الحساب الإعلاني (TOKEN|ad_account_id)",
    prerequisites: [
      {
        en: "A Pinterest app holding ads:read.",
        ar: "تطبيق بنترست بصلاحية ads:read.",
      },
      {
        en: "An ad account id from Pinterest Ads Manager.",
        ar: "معرّف حساب إعلاني من Pinterest Ads Manager.",
      },
    ],
    steps: [
      {
        en: "developers.pinterest.com → your app → generate a token with ads:read.",
        ar: "developers.pinterest.com → تطبيقك → أنشئ توكنًا بصلاحية ads:read.",
      },
      {
        en: "Copy the ad account id from the Ads Manager URL.",
        ar: "انسخ معرّف الحساب من رابط Ads Manager.",
      },
      {
        en: "Paste token and account id as TOKEN|ad_account_id",
        ar: "الصق التوكن والمعرّف بصيغة TOKEN|ad_account_id",
      },
    ],
    verifyEn: "GET /v5/ad_accounts returns the ad account.",
    verifyAr: "GET /v5/ad_accounts يعيد الحساب الإعلاني.",
    limitsEn: "Reads only: ad accounts and campaigns.",
    limitsAr: "قراءة فقط: الحسابات الإعلانية والحملات.",
    docsUrl: "https://developers.pinterest.com/docs/api/v5/",
  },
  {
    providerId: "reddit_ads",
    selfServe: true,
    connection: "token",
    credentialEn: "Access token + account id (TOKEN|account_id)",
    credentialAr: "توكن الوصول ومعرّف الحساب (TOKEN|account_id)",
    prerequisites: [
      { en: "A Reddit Ads account.", ar: "حساب Reddit Ads." },
      {
        en: "A token with the adsread scope; every request needs a descriptive User-Agent.",
        ar: "توكن بصلاحية adsread، وكل طلب يحتاج User-Agent وصفيًا.",
      },
    ],
    steps: [
      {
        en: "ads.reddit.com → developer app → request adsread.",
        ar: "ads.reddit.com → تطبيق مطوّر → اطلب adsread.",
      },
      {
        en: "Copy the token and the ad account id.",
        ar: "انسخ التوكن ومعرّف الحساب الإعلاني.",
      },
      {
        en: "Paste both as TOKEN|account_id",
        ar: "الصق الاثنين بصيغة TOKEN|account_id",
      },
    ],
    verifyEn: "GET /api/v3/me returns the token identity.",
    verifyAr: "GET /api/v3/me يعيد هوية التوكن.",
    limitsEn: "Reads only: identity and one account's campaigns.",
    limitsAr: "قراءة فقط: الهوية وحملات حساب واحد.",
    docsUrl: "https://ads-api.reddit.com/docs/v3/",
  },
  {
    providerId: "amazon_ads",
    selfServe: true,
    connection: "token",
    credentialEn:
      "Access token, Login-with-Amazon client id and profile id (TOKEN|client_id|profile_id)",
    credentialAr:
      "توكن الوصول ومعرّف عميل Login with Amazon ومعرّف الملف (TOKEN|client_id|profile_id)",
    prerequisites: [
      {
        en: "An Amazon Ads account with API access.",
        ar: "حساب Amazon Ads بصلاحية API.",
      },
      {
        en: "A Login with Amazon app that holds the client id and a refresh token.",
        ar: "تطبيق Login with Amazon يحمل معرّف العميل وتوكن تحديث.",
      },
      {
        en: "The advertising profile id from the Amazon Ads console.",
        ar: "معرّف الملف الإعلاني من لوحة Amazon Ads.",
      },
    ],
    steps: [
      {
        en: "advertising.amazon.com → API access → create a Login with Amazon app.",
        ar: "advertising.amazon.com → وصول API → أنشئ تطبيق Login with Amazon.",
      },
      {
        en: "Exchange the refresh token for an access token (one hour), then read the profile id.",
        ar: "بادل توكن التحديث بتوكن وصول (ساعة) ثم اقرأ معرّف الملف.",
      },
      {
        en: "Paste all three as TOKEN|client_id|profile_id",
        ar: "الصق الثلاثة بصيغة TOKEN|client_id|profile_id",
      },
    ],
    verifyEn: "GET /v2/profiles with the three headers returns the profile.",
    verifyAr: "GET /v2/profiles مع الترويسات الثلاث يعيد الملف.",
    limitsEn:
      "Reads only, and the token must be re-minted hourly from the tenant's own refresh token.",
    limitsAr: "قراءة فقط، والتوكن يجب تجديده كل ساعة من توكن تحديث العميل.",
    docsUrl: "https://advertising.amazon.com/API/docs/en-us",
  },
  {
    providerId: "x_ads",
    selfServe: true,
    connection: "token",
    credentialEn: "OAuth2 access token + ads account id (TOKEN|account_id)",
    credentialAr: "توكن OAuth2 ومعرّف الحساب الإعلاني (TOKEN|account_id)",
    prerequisites: [
      { en: "An X Ads account.", ar: "حساب X Ads." },
      {
        en: "A developer app with Ads API access and an OAuth2 user token.",
        ar: "تطبيق مطوّر بصلاحية Ads API وتوكن مستخدم OAuth2.",
      },
    ],
    steps: [
      {
        en: "developer.x.com → your app → Ads API.",
        ar: "developer.x.com → تطبيقك → Ads API.",
      },
      {
        en: "Complete OAuth2 and copy the token, then copy the account id from ads.x.com.",
        ar: "أكمل OAuth2 وانسخ التوكن ثم معرّف الحساب من ads.x.com.",
      },
      {
        en: "Paste both as TOKEN|account_id",
        ar: "الصق الاثنين بصيغة TOKEN|account_id",
      },
    ],
    verifyEn: "GET /12/accounts returns the ads account.",
    verifyAr: "GET /12/accounts يعيد الحساب الإعلاني.",
    limitsEn: "Reads only: accounts and campaigns.",
    limitsAr: "قراءة فقط: الحسابات والحملات.",
    docsUrl: "https://developer.x.com/en/docs/x-ads-api",
  },
  {
    providerId: "hubspot",
    selfServe: true,
    connection: "token",
    credentialEn: "Private app access token (pat-…)",
    credentialAr: "توكن تطبيق خاص (pat-…)",
    prerequisites: [
      { en: "A HubSpot portal.", ar: "بوابة هبسبوت." },
      {
        en: "A private app with the CRM read scopes.",
        ar: "تطبيق خاص بصلاحيات قراءة CRM.",
      },
    ],
    steps: [
      {
        en: "Settings → Integrations → Private apps → create an app.",
        ar: "الإعدادات → التكاملات → التطبيقات الخاصة → أنشئ تطبيقًا.",
      },
      {
        en: "Add crm.objects.contacts.read and crm.objects.deals.read, then copy the token.",
        ar: "أضف crm.objects.contacts.read وcrm.objects.deals.read ثم انسخ التوكن.",
      },
      { en: "Paste the token into the card.", ar: "الصق التوكن في الكارت." },
    ],
    verifyEn: "GET /crm/v3/objects/contacts?limit=1 returns a result list.",
    verifyAr: "GET /crm/v3/objects/contacts?limit=1 يعيد قائمة نتائج.",
    limitsEn: "Reads only: contacts and deals.",
    limitsAr: "قراءة فقط: جهات الاتصال والصفقات.",
    docsUrl: "https://developers.hubspot.com/docs/api/overview",
  },
  {
    providerId: "airtable",
    selfServe: true,
    connection: "token",
    credentialEn:
      "Personal access token, base id and table id (TOKEN|app…|tbl…)",
    credentialAr: "توكن شخصي ومعرّف القاعدة والجدول (TOKEN|app…|tbl…)",
    prerequisites: [
      {
        en: "An Airtable account with a base and a table.",
        ar: "حساب إيرتيبل بقاعدة وجدول.",
      },
      {
        en: "A personal access token holding data.records:read and schema.bases:read.",
        ar: "توكن شخصي بصلاحيات data.records:read وschema.bases:read.",
      },
    ],
    steps: [
      {
        en: "airtable.com/create/tokens → create a token with both scopes.",
        ar: "airtable.com/create/tokens → أنشئ توكنًا بالصلاحيتين.",
      },
      {
        en: "Add the base to the token's access list.",
        ar: "أضف القاعدة إلى قائمة وصول التوكن.",
      },
      {
        en: "Paste token, base id app… and table id tbl… as TOKEN|app…|tbl…",
        ar: "الصق التوكن ومعرّف القاعدة app… والجدول tbl… بصيغة TOKEN|app…|tbl…",
      },
    ],
    verifyEn: "GET /v0/meta/bases returns the bases the token can read.",
    verifyAr: "GET /v0/meta/bases يعيد القواعد التي يقرأها التوكن.",
    limitsEn: "Reads only: bases and records.",
    limitsAr: "قراءة فقط: القواعد والسجلات.",
    docsUrl: "https://airtable.com/developers/web/api/introduction",
  },
  {
    providerId: "lovable",
    selfServe: true,
    connection: "token",
    credentialEn:
      "Connect with Lovable, or a workspace API key (lov_…) optionally followed by |WORKSPACE_ID",
    credentialAr:
      "اتصال بزر لوفابل، أو مفتاح API لمساحة العمل (lov_…) ويمكن إضافة ‎|WORKSPACE_ID",
    prerequisites: [
      {
        en: "A Lovable workspace on the Business or Enterprise plan (Lovable's API needs it).",
        ar: "مساحة عمل في لوفابل على باقة Business أو Enterprise (يتطلبها API لوفابل).",
      },
      {
        en: "For one-click connect: you approve read-only access on Lovable's consent screen.",
        ar: "للاتصال بضغطة: توافق على صلاحيات القراءة فقط في شاشة موافقة لوفابل.",
      },
    ],
    steps: [
      {
        en: "Press Connect and approve on Lovable; you come back connected.",
        ar: "اضغط اتصال ووافق في لوفابل؛ ترجع وأنت متصل.",
      },
      {
        en: "Or: Lovable → Workspace settings → API keys → create a key.",
        ar: "أو: لوفابل ← إعدادات مساحة العمل ← API keys ← أنشئ مفتاحًا.",
      },
      {
        en: "Paste the key, and add |WORKSPACE_ID to read that workspace's projects.",
        ar: "الصق المفتاح، وأضف ‎|WORKSPACE_ID لقراءة مشاريع تلك المساحة.",
      },
    ],
    verifyEn:
      "GET /v1/token (API key) or the OAuth userinfo returns the signed-in account.",
    verifyAr:
      "GET /v1/token (مفتاح API) أو userinfo في OAuth يعيد الحساب المتصل.",
    limitsEn:
      "Reads only: workspaces and projects. Creating or editing projects stays in Lovable.",
    limitsAr:
      "قراءة فقط: مساحات العمل والمشاريع. إنشاء المشاريع وتعديلها يبقى داخل لوفابل.",
    docsUrl: "https://docs.lovable.dev/integrations/lovable-api",
  },
];

const PLAYBOOK_INDEX = new Map(
  INTEGRATION_PLAYBOOKS.map((playbook) => [playbook.providerId, playbook])
);

export function getPlaybook(providerId: string) {
  return PLAYBOOK_INDEX.get(providerId) ?? null;
}

export function playbookTokenProvider(providerId: string) {
  return PLAYBOOK_INDEX.get(providerId)?.tokenProviderId ?? null;
}
