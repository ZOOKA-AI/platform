CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY);

CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;

CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;

CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;

CREATE TABLE public."Affiliate" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "code" character varying(64) NOT NULL,
  "name" character varying(255),
  "platform" character varying(64),
  "commissionPct" integer DEFAULT 20 NOT NULL,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."AgentMessage" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" uuid NOT NULL,
  "userId" uuid NOT NULL,
  "conversationKey" character varying(128) NOT NULL,
  "role" character varying(16) NOT NULL,
  "content" text NOT NULL,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."Base44AgentSession" (
  "userId" uuid NOT NULL,
  "organizationId" uuid NOT NULL,
  "conversationId" text NOT NULL,
  "turns" integer DEFAULT 0 NOT NULL,
  "credits" integer DEFAULT 0 NOT NULL,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."BlogPost" (
  "slug" text NOT NULL,
  "lang" character varying(8) DEFAULT 'en'::character varying NOT NULL,
  "title" text NOT NULL,
  "excerpt" text,
  "body" text NOT NULL,
  "keyword" text,
  "status" character varying(16) DEFAULT 'draft'::character varying NOT NULL,
  "author" text DEFAULT 'Zooka AI'::text NOT NULL,
  "published_at" timestamp without time zone,
  "created_at" timestamp without time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."Chat" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "createdAt" timestamp without time zone NOT NULL,
  "userId" uuid NOT NULL,
  "title" text NOT NULL,
  "visibility" character varying DEFAULT 'private'::character varying NOT NULL,
  "organizationId" uuid NOT NULL
);

CREATE TABLE public."Document" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "createdAt" timestamp without time zone NOT NULL,
  "title" text NOT NULL,
  "content" text,
  "userId" uuid NOT NULL,
  "text" character varying DEFAULT 'text'::character varying NOT NULL,
  "organizationId" uuid NOT NULL
);

CREATE TABLE public."GoogleDriveConnection" (
  "organizationId" uuid NOT NULL,
  "encryptedTokens" text NOT NULL,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp without time zone DEFAULT now() NOT NULL,
  "connectionId" uuid DEFAULT gen_random_uuid() NOT NULL
);

CREATE TABLE public."GuestUsage" (
  "key" character varying(128) NOT NULL,
  "count" integer DEFAULT 0 NOT NULL,
  "updatedAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."Invitation" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" uuid NOT NULL,
  "email" character varying(254) NOT NULL,
  "role" character varying DEFAULT 'member'::character varying NOT NULL,
  "invitedBy" uuid NOT NULL,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
  "expiresAt" timestamp without time zone NOT NULL,
  "acceptedAt" timestamp without time zone
);

CREATE TABLE public."MediaJob" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" uuid NOT NULL,
  "actionType" character varying(16) NOT NULL,
  "prompt" text NOT NULL,
  "status" character varying DEFAULT 'queued'::character varying NOT NULL,
  "assetUrl" text,
  "error" text,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."Message" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "chatId" uuid NOT NULL,
  "role" character varying NOT NULL,
  "content" json NOT NULL,
  "createdAt" timestamp without time zone NOT NULL
);

CREATE TABLE public."Message_v2" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "chatId" uuid NOT NULL,
  "role" character varying NOT NULL,
  "parts" json NOT NULL,
  "attachments" json NOT NULL,
  "createdAt" timestamp without time zone NOT NULL
);

CREATE TABLE public."N8nConnection" (
  "organizationId" uuid NOT NULL,
  "encryptedCredentials" text NOT NULL,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."OAuthConnection" (
  "organizationId" uuid NOT NULL,
  "provider" character varying(32) NOT NULL,
  "encryptedTokens" text NOT NULL,
  "accountId" text,
  "accountName" text,
  "avatarUrl" text,
  "scopes" text,
  "tokenExpiresAt" timestamp without time zone,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."Organization" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."OrganizationMember" (
  "organizationId" uuid NOT NULL,
  "userId" uuid NOT NULL,
  "role" character varying DEFAULT 'member'::character varying NOT NULL,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."PasswordResetToken" (
  "tokenHash" character varying(64) NOT NULL,
  "userId" uuid NOT NULL,
  "expiresAt" timestamp without time zone NOT NULL,
  "usedAt" timestamp without time zone,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."Project" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" uuid NOT NULL,
  "createdBy" uuid,
  "name" text NOT NULL,
  "subdomain" character varying(63) NOT NULL,
  "customDomain" character varying(253),
  "status" character varying(16) DEFAULT 'CREATING'::character varying NOT NULL,
  "templateId" text,
  "templateConfig" json,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."ReferralEvent" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "code" character varying(64) NOT NULL,
  "event" character varying(16) NOT NULL,
  "userId" uuid,
  "organizationId" uuid,
  "plan" character varying(32),
  "amountCents" integer,
  "externalRef" character varying(255),
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."Stream" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "chatId" uuid NOT NULL,
  "createdAt" timestamp without time zone NOT NULL
);

CREATE TABLE public."StudioProject" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" uuid NOT NULL,
  "name" text NOT NULL,
  "html" text NOT NULL,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
  "updatedAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."Subscription" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" uuid NOT NULL,
  "plan" character varying DEFAULT 'free'::character varying NOT NULL,
  "status" character varying DEFAULT 'active'::character varying NOT NULL,
  "externalCustomerId" text,
  "externalSubscriptionId" text,
  "periodEnd" timestamp without time zone,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."Suggestion" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "documentId" uuid NOT NULL,
  "documentCreatedAt" timestamp without time zone NOT NULL,
  "originalText" text NOT NULL,
  "suggestedText" text NOT NULL,
  "description" text,
  "isResolved" boolean DEFAULT false NOT NULL,
  "userId" uuid NOT NULL,
  "createdAt" timestamp without time zone NOT NULL
);

CREATE TABLE public."UsageEvent" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "organizationId" uuid NOT NULL,
  "userId" uuid NOT NULL,
  "event" character varying(64) NOT NULL,
  "quantity" integer DEFAULT 1 NOT NULL,
  "createdAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."User" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "email" character varying(64) NOT NULL,
  "password" character varying(64)
);

CREATE TABLE public."Vote" (
  "chatId" uuid NOT NULL,
  "messageId" uuid NOT NULL,
  "isUpvoted" boolean NOT NULL
);

CREATE TABLE public."Vote_v2" (
  "chatId" uuid NOT NULL,
  "messageId" uuid NOT NULL,
  "isUpvoted" boolean NOT NULL
);

CREATE TABLE public."WebhookEvent" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "provider" character varying(32) NOT NULL,
  "externalId" character varying(255) NOT NULL,
  "payload" json,
  "receivedAt" timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."agents" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "org_id" uuid,
  "commission_rate" numeric(5,4) DEFAULT 0.0,
  "metadata" jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."ai_jobs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid,
  "org_id" uuid,
  "job_type" text,
  "prompt" text,
  "status" text DEFAULT 'queued'::text,
  "result_url" text,
  "provider" text,
  "provider_response" jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."apps" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "owner" uuid NOT NULL,
  "title" text NOT NULL,
  "description" text,
  "short_url" text,
  "repo_url" text,
  "live_url" text,
  "visibility" text DEFAULT 'private'::text,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."integration_provider" (
  "id" text NOT NULL,
  "name" text NOT NULL,
  "name_ar" text NOT NULL,
  "category" text NOT NULL,
  "description" text,
  "description_ar" text,
  "auth_type" text DEFAULT 'oauth2'::text NOT NULL,
  "scopes" text[] DEFAULT '{}'::text[] NOT NULL,
  "status" text DEFAULT 'available'::text NOT NULL,
  "is_managed" boolean DEFAULT false NOT NULL,
  "capabilities" text[] DEFAULT '{}'::text[] NOT NULL,
  "docs_url" text,
  "sort_order" integer DEFAULT 100 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public."integrations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "app_id" uuid,
  "provider" text NOT NULL,
  "provider_user_id" text,
  "access_token" text,
  "refresh_token" text,
  "meta" jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."media" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "owner_id" uuid NOT NULL,
  "owner_type" text NOT NULL,
  "bucket" text NOT NULL,
  "path" text NOT NULL,
  "type" text,
  "metadata" jsonb,
  "created_at" timestamp with time zone DEFAULT now(),
  "bucket_id" uuid
);

CREATE TABLE public."memberships" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid,
  "user_id" uuid NOT NULL,
  "role_id" uuid,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."messages" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "channel" text NOT NULL,
  "sender_id" uuid,
  "payload" jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."organizations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "domain" text,
  "country" text,
  "metadata" jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."products" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid,
  "title" text NOT NULL,
  "description" text,
  "price_cents" bigint DEFAULT 0,
  "currency" text DEFAULT 'USD'::text,
  "metadata" jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."roles" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "permissions" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."storage_buckets" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "public" boolean DEFAULT false,
  "metadata" jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."transactions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "wallet_id" uuid,
  "amount_cents" bigint NOT NULL,
  "currency" text DEFAULT 'USD'::text,
  "status" text DEFAULT 'pending'::text,
  "provider" text,
  "provider_data" jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."wallets" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "owner_type" text NOT NULL,
  "owner_id" uuid NOT NULL,
  "balance_cents" bigint DEFAULT 0,
  "currency" text DEFAULT 'USD'::text,
  "metadata" jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."zooka_activity_logs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "action_type" character varying(100) NOT NULL,
  "entity_type" character varying(100),
  "entity_id" uuid,
  "details" jsonb,
  "ip_address" character varying(45),
  "user_agent" text,
  "location_data" jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."zooka_ai_content" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "content_type" character varying(50) NOT NULL,
  "prompt" text NOT NULL,
  "result_url" text,
  "result_data" jsonb,
  "model_used" character varying(100),
  "generation_params" jsonb,
  "status" character varying(20) DEFAULT 'pending'::character varying,
  "error_message" text,
  "processing_time_ms" integer,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."zooka_bookings" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "landmark_id" uuid NOT NULL,
  "booking_date" date NOT NULL,
  "guests" integer DEFAULT 1,
  "total_price" numeric(10,2),
  "status" character varying(50) DEFAULT 'pending'::character varying,
  "created_at" timestamp without time zone DEFAULT now()
);

CREATE TABLE public."zooka_businesses" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "owner_id" uuid NOT NULL,
  "name" character varying(255) NOT NULL,
  "description" text,
  "logo_url" text,
  "industry" character varying(100),
  "website" character varying(255),
  "email" character varying(255),
  "phone" character varying(50),
  "address" jsonb,
  "social_links" jsonb,
  "employees_count" integer DEFAULT 1,
  "is_verified" boolean DEFAULT false,
  "settings" jsonb,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."zooka_contacts" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "contact_name" character varying(255) NOT NULL,
  "phone" character varying(50),
  "email" character varying(255),
  "country" character varying(100),
  "is_verified" boolean DEFAULT false,
  "created_at" timestamp without time zone DEFAULT now()
);

CREATE TABLE public."zooka_conversations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "participants" uuid[] NOT NULL,
  "type" character varying(20) DEFAULT 'direct'::character varying,
  "name" character varying(255),
  "avatar_url" text,
  "last_message_id" uuid,
  "last_message_at" timestamp with time zone,
  "is_archived" boolean DEFAULT false,
  "settings" jsonb,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."zooka_gifts" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "sender_id" uuid NOT NULL,
  "recipient_id" uuid NOT NULL,
  "gift_type" character varying(50) NOT NULL,
  "title" character varying(255),
  "message" text,
  "value" numeric(12,2),
  "currency" character varying(10) DEFAULT 'USD'::character varying,
  "status" character varying(20) DEFAULT 'pending'::character varying,
  "claimed_at" timestamp with time zone,
  "expires_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."zooka_landmarks" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" character varying(255) NOT NULL,
  "name_ar" character varying(255),
  "description" text,
  "location" character varying(255),
  "latitude" numeric(10,8),
  "longitude" numeric(11,8),
  "price" numeric(10,2),
  "rating" numeric(3,2),
  "image_url" text,
  "category" character varying(100),
  "created_at" timestamp without time zone DEFAULT now()
);

CREATE TABLE public."zooka_marketplace_products" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "title" character varying(255) NOT NULL,
  "description" text,
  "price" numeric(12,2) NOT NULL,
  "currency" character varying(10) DEFAULT 'USD'::character varying,
  "category" character varying(100),
  "images" text[],
  "stock_quantity" integer DEFAULT 0,
  "is_active" boolean DEFAULT true,
  "rating" numeric(3,2) DEFAULT 0,
  "reviews_count" integer DEFAULT 0,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."zooka_media_files" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "file_name" character varying(255) NOT NULL,
  "file_type" character varying(100),
  "file_size" bigint,
  "mime_type" character varying(100),
  "storage_path" text NOT NULL,
  "public_url" text,
  "thumbnail_url" text,
  "metadata" jsonb,
  "folder_id" uuid,
  "is_public" boolean DEFAULT false,
  "download_count" integer DEFAULT 0,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."zooka_messages" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "sender_id" uuid NOT NULL,
  "receiver_id" uuid NOT NULL,
  "content" text NOT NULL,
  "is_read" boolean DEFAULT false,
  "created_at" timestamp without time zone DEFAULT now()
);

CREATE TABLE public."zooka_notifications" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "type" character varying(50) NOT NULL,
  "title" character varying(255) NOT NULL,
  "message" text,
  "data" jsonb,
  "is_read" boolean DEFAULT false,
  "action_url" text,
  "icon" character varying(100),
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."zooka_orders" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "product_id" uuid NOT NULL,
  "quantity" integer DEFAULT 1 NOT NULL,
  "unit_price" numeric(12,2) NOT NULL,
  "total_price" numeric(12,2) NOT NULL,
  "currency" character varying(10) DEFAULT 'USD'::character varying,
  "status" character varying(50) DEFAULT 'pending'::character varying,
  "shipping_address" jsonb,
  "payment_method" character varying(50),
  "payment_id" character varying(255),
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."zooka_payments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "amount" numeric(12,2) NOT NULL,
  "currency" character varying(10) DEFAULT 'USD'::character varying,
  "type" character varying(50) NOT NULL,
  "status" character varying(20) DEFAULT 'pending'::character varying,
  "payment_method" character varying(50),
  "provider" character varying(50),
  "provider_payment_id" character varying(255),
  "metadata" jsonb,
  "description" text,
  "refund_amount" numeric(12,2) DEFAULT 0,
  "refunded_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now(),
  "completed_at" timestamp with time zone
);

CREATE TABLE public."zooka_projects" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "name" character varying(255) NOT NULL,
  "description" text,
  "html_content" text,
  "css_content" text,
  "js_content" text,
  "is_public" boolean DEFAULT false,
  "created_at" timestamp without time zone DEFAULT now(),
  "updated_at" timestamp without time zone DEFAULT now()
);

CREATE TABLE public."zooka_reviews" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "entity_type" character varying(50) NOT NULL,
  "entity_id" uuid NOT NULL,
  "rating" integer NOT NULL,
  "title" character varying(255),
  "content" text,
  "pros" text[],
  "cons" text[],
  "images" text[],
  "is_verified" boolean DEFAULT false,
  "helpful_count" integer DEFAULT 0,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."zooka_settings" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "language" character varying(10) DEFAULT 'ar'::character varying,
  "theme" character varying(20) DEFAULT 'dark'::character varying,
  "notifications_enabled" boolean DEFAULT true,
  "prayer_times_enabled" boolean DEFAULT true,
  "hijri_calendar_enabled" boolean DEFAULT true,
  "created_at" timestamp without time zone DEFAULT now()
);

CREATE TABLE public."zooka_social_accounts" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "platform" character varying(50) NOT NULL,
  "account_name" character varying(255),
  "account_id" character varying(255),
  "access_token" text,
  "refresh_token" text,
  "token_expires_at" timestamp with time zone,
  "followers_count" integer DEFAULT 0,
  "following_count" integer DEFAULT 0,
  "posts_count" integer DEFAULT 0,
  "is_connected" boolean DEFAULT true,
  "last_sync_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."zooka_subscriptions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "plan_id" character varying(100) NOT NULL,
  "plan_name" character varying(255),
  "price" numeric(12,2),
  "currency" character varying(10) DEFAULT 'USD'::character varying,
  "billing_cycle" character varying(20) DEFAULT 'monthly'::character varying,
  "status" character varying(20) DEFAULT 'active'::character varying,
  "features" jsonb,
  "started_at" timestamp with time zone DEFAULT now(),
  "expires_at" timestamp with time zone,
  "cancelled_at" timestamp with time zone,
  "payment_method" character varying(50),
  "stripe_subscription_id" character varying(255),
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."zooka_tasks" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "title" character varying(255) NOT NULL,
  "description" text,
  "due_date" date,
  "priority" character varying(20) DEFAULT 'medium'::character varying,
  "status" character varying(20) DEFAULT 'pending'::character varying,
  "category" character varying(100),
  "tags" text[],
  "reminder_at" timestamp with time zone,
  "completed_at" timestamp with time zone,
  "is_recurring" boolean DEFAULT false,
  "recurrence_pattern" character varying(50),
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."zooka_tickets" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "subject" character varying(255) NOT NULL,
  "description" text,
  "priority" character varying(50) DEFAULT 'medium'::character varying,
  "status" character varying(50) DEFAULT 'open'::character varying,
  "assigned_to" uuid,
  "created_at" timestamp without time zone DEFAULT now(),
  "updated_at" timestamp without time zone DEFAULT now()
);

CREATE TABLE public."zooka_transactions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "wallet_id" uuid NOT NULL,
  "type" character varying(50) NOT NULL,
  "amount" numeric(15,2) NOT NULL,
  "description" text,
  "status" character varying(50) DEFAULT 'completed'::character varying,
  "created_at" timestamp without time zone DEFAULT now()
);

CREATE TABLE public."zooka_user_profiles_extended" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "avatar_url" text,
  "cover_image_url" text,
  "bio" text,
  "location" character varying(255),
  "website" character varying(255),
  "social_links" jsonb,
  "preferences" jsonb,
  "subscription_tier" character varying(50) DEFAULT 'free'::character varying,
  "subscription_expires_at" timestamp with time zone,
  "total_storage_used" bigint DEFAULT 0,
  "storage_limit" bigint DEFAULT 104857600,
  "api_calls_used" integer DEFAULT 0,
  "api_calls_limit" integer DEFAULT 1000,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public."zooka_users" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "email" character varying(255) NOT NULL,
  "full_name" character varying(255) NOT NULL,
  "phone" character varying(50),
  "avatar_url" text,
  "role" character varying(50) DEFAULT 'user'::character varying,
  "is_verified" boolean DEFAULT false,
  "created_at" timestamp without time zone DEFAULT now(),
  "updated_at" timestamp without time zone DEFAULT now()
);

CREATE TABLE public."zooka_wallets" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "currency" character varying(10) NOT NULL,
  "balance" numeric(15,2) DEFAULT 0,
  "is_primary" boolean DEFAULT false,
  "created_at" timestamp without time zone DEFAULT now()
);

ALTER TABLE public."Affiliate" ADD CONSTRAINT "Affiliate_pkey" PRIMARY KEY (id);

ALTER TABLE public."AgentMessage" ADD CONSTRAINT "AgentMessage_pkey" PRIMARY KEY (id);

ALTER TABLE public."Base44AgentSession" ADD CONSTRAINT "Base44AgentSession_pkey" PRIMARY KEY ("userId");

ALTER TABLE public."BlogPost" ADD CONSTRAINT "BlogPost_pkey" PRIMARY KEY (slug);

ALTER TABLE public."Chat" ADD CONSTRAINT "Chat_pkey" PRIMARY KEY (id);

ALTER TABLE public."Document" ADD CONSTRAINT "Document_id_createdAt_pk" PRIMARY KEY (id, "createdAt");

ALTER TABLE public."GoogleDriveConnection" ADD CONSTRAINT "GoogleDriveConnection_pkey" PRIMARY KEY ("organizationId");

ALTER TABLE public."GuestUsage" ADD CONSTRAINT "GuestUsage_pkey" PRIMARY KEY (key);

ALTER TABLE public."Invitation" ADD CONSTRAINT "Invitation_pkey" PRIMARY KEY (id);

ALTER TABLE public."MediaJob" ADD CONSTRAINT "MediaJob_pkey" PRIMARY KEY (id);

ALTER TABLE public."Message" ADD CONSTRAINT "Message_pkey" PRIMARY KEY (id);

ALTER TABLE public."Message_v2" ADD CONSTRAINT "Message_v2_pkey" PRIMARY KEY (id);

ALTER TABLE public."N8nConnection" ADD CONSTRAINT "N8nConnection_pkey" PRIMARY KEY ("organizationId");

ALTER TABLE public."OAuthConnection" ADD CONSTRAINT "OAuthConnection_organizationId_provider_pk" PRIMARY KEY ("organizationId", provider);

ALTER TABLE public."Organization" ADD CONSTRAINT "Organization_pkey" PRIMARY KEY (id);

ALTER TABLE public."OrganizationMember" ADD CONSTRAINT "OrganizationMember_organizationId_userId_pk" PRIMARY KEY ("organizationId", "userId");

ALTER TABLE public."PasswordResetToken" ADD CONSTRAINT "PasswordResetToken_pkey" PRIMARY KEY ("tokenHash");

ALTER TABLE public."Project" ADD CONSTRAINT "Project_pkey" PRIMARY KEY (id);

ALTER TABLE public."ReferralEvent" ADD CONSTRAINT "ReferralEvent_pkey" PRIMARY KEY (id);

ALTER TABLE public."Stream" ADD CONSTRAINT "Stream_id_pk" PRIMARY KEY (id);

ALTER TABLE public."StudioProject" ADD CONSTRAINT "StudioProject_pkey" PRIMARY KEY (id);

ALTER TABLE public."Subscription" ADD CONSTRAINT "Subscription_pkey" PRIMARY KEY (id);

ALTER TABLE public."Suggestion" ADD CONSTRAINT "Suggestion_id_pk" PRIMARY KEY (id);

ALTER TABLE public."UsageEvent" ADD CONSTRAINT "UsageEvent_pkey" PRIMARY KEY (id);

ALTER TABLE public."User" ADD CONSTRAINT "User_pkey" PRIMARY KEY (id);

ALTER TABLE public."Vote" ADD CONSTRAINT "Vote_chatId_messageId_pk" PRIMARY KEY ("chatId", "messageId");

ALTER TABLE public."Vote_v2" ADD CONSTRAINT "Vote_v2_chatId_messageId_pk" PRIMARY KEY ("chatId", "messageId");

ALTER TABLE public."WebhookEvent" ADD CONSTRAINT "WebhookEvent_pkey" PRIMARY KEY (id);

ALTER TABLE public."agents" ADD CONSTRAINT "agents_pkey" PRIMARY KEY (id);

ALTER TABLE public."ai_jobs" ADD CONSTRAINT "ai_jobs_pkey" PRIMARY KEY (id);

ALTER TABLE public."apps" ADD CONSTRAINT "apps_pkey" PRIMARY KEY (id);

ALTER TABLE public."integration_provider" ADD CONSTRAINT "integration_provider_pkey" PRIMARY KEY (id);

ALTER TABLE public."integrations" ADD CONSTRAINT "integrations_pkey" PRIMARY KEY (id);

ALTER TABLE public."media" ADD CONSTRAINT "media_pkey" PRIMARY KEY (id);

ALTER TABLE public."memberships" ADD CONSTRAINT "memberships_pkey" PRIMARY KEY (id);

ALTER TABLE public."messages" ADD CONSTRAINT "messages_pkey" PRIMARY KEY (id);

ALTER TABLE public."organizations" ADD CONSTRAINT "organizations_pkey" PRIMARY KEY (id);

ALTER TABLE public."products" ADD CONSTRAINT "products_pkey" PRIMARY KEY (id);

ALTER TABLE public."roles" ADD CONSTRAINT "roles_pkey" PRIMARY KEY (id);

ALTER TABLE public."storage_buckets" ADD CONSTRAINT "storage_buckets_pkey" PRIMARY KEY (id);

ALTER TABLE public."transactions" ADD CONSTRAINT "transactions_pkey" PRIMARY KEY (id);

ALTER TABLE public."wallets" ADD CONSTRAINT "wallets_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_activity_logs" ADD CONSTRAINT "zooka_activity_logs_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_ai_content" ADD CONSTRAINT "zooka_ai_content_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_bookings" ADD CONSTRAINT "zooka_bookings_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_businesses" ADD CONSTRAINT "zooka_businesses_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_contacts" ADD CONSTRAINT "zooka_contacts_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_conversations" ADD CONSTRAINT "zooka_conversations_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_gifts" ADD CONSTRAINT "zooka_gifts_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_landmarks" ADD CONSTRAINT "zooka_landmarks_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_marketplace_products" ADD CONSTRAINT "zooka_marketplace_products_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_media_files" ADD CONSTRAINT "zooka_media_files_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_messages" ADD CONSTRAINT "zooka_messages_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_notifications" ADD CONSTRAINT "zooka_notifications_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_orders" ADD CONSTRAINT "zooka_orders_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_payments" ADD CONSTRAINT "zooka_payments_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_projects" ADD CONSTRAINT "zooka_projects_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_reviews" ADD CONSTRAINT "zooka_reviews_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_settings" ADD CONSTRAINT "zooka_settings_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_social_accounts" ADD CONSTRAINT "zooka_social_accounts_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_subscriptions" ADD CONSTRAINT "zooka_subscriptions_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_tasks" ADD CONSTRAINT "zooka_tasks_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_tickets" ADD CONSTRAINT "zooka_tickets_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_transactions" ADD CONSTRAINT "zooka_transactions_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_user_profiles_extended" ADD CONSTRAINT "zooka_user_profiles_extended_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_users" ADD CONSTRAINT "zooka_users_pkey" PRIMARY KEY (id);

ALTER TABLE public."zooka_wallets" ADD CONSTRAINT "zooka_wallets_pkey" PRIMARY KEY (id);

ALTER TABLE public."Affiliate" ADD CONSTRAINT "Affiliate_code_unique" UNIQUE (code);

ALTER TABLE public."Invitation" ADD CONSTRAINT "Invitation_organizationId_email_unique" UNIQUE ("organizationId", email);

ALTER TABLE public."Project" ADD CONSTRAINT "Project_subdomain_unique" UNIQUE (subdomain);

ALTER TABLE public."Subscription" ADD CONSTRAINT "Subscription_organizationId_unique" UNIQUE ("organizationId");

ALTER TABLE public."WebhookEvent" ADD CONSTRAINT "WebhookEvent_provider_externalId_key" UNIQUE (provider, "externalId");

ALTER TABLE public."memberships" ADD CONSTRAINT "memberships_org_id_user_id_key" UNIQUE (org_id, user_id);

ALTER TABLE public."roles" ADD CONSTRAINT "roles_name_key" UNIQUE (name);

ALTER TABLE public."storage_buckets" ADD CONSTRAINT "storage_buckets_name_key" UNIQUE (name);

ALTER TABLE public."zooka_settings" ADD CONSTRAINT "zooka_settings_user_id_key" UNIQUE (user_id);

ALTER TABLE public."zooka_user_profiles_extended" ADD CONSTRAINT "zooka_user_profiles_extended_user_id_key" UNIQUE (user_id);

ALTER TABLE public."zooka_users" ADD CONSTRAINT "zooka_users_email_key" UNIQUE (email);

ALTER TABLE public."zooka_reviews" ADD CONSTRAINT "zooka_reviews_rating_check" CHECK (((rating >= 1) AND (rating <= 5)));

ALTER TABLE public."AgentMessage" ADD CONSTRAINT "AgentMessage_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;

ALTER TABLE public."Base44AgentSession" ADD CONSTRAINT "Base44AgentSession_organizationId_Organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;

ALTER TABLE public."Base44AgentSession" ADD CONSTRAINT "Base44AgentSession_userId_User_id_fk" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE CASCADE;

ALTER TABLE public."Chat" ADD CONSTRAINT "Chat_organizationId_Organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id);

ALTER TABLE public."Chat" ADD CONSTRAINT "Chat_userId_User_id_fk" FOREIGN KEY ("userId") REFERENCES "User"(id);

ALTER TABLE public."Document" ADD CONSTRAINT "Document_organizationId_Organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id);

ALTER TABLE public."Document" ADD CONSTRAINT "Document_userId_User_id_fk" FOREIGN KEY ("userId") REFERENCES "User"(id);

ALTER TABLE public."GoogleDriveConnection" ADD CONSTRAINT "GoogleDriveConnection_organizationId_Organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;

ALTER TABLE public."Invitation" ADD CONSTRAINT "Invitation_invitedBy_User_id_fk" FOREIGN KEY ("invitedBy") REFERENCES "User"(id);

ALTER TABLE public."Invitation" ADD CONSTRAINT "Invitation_organizationId_Organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;

ALTER TABLE public."MediaJob" ADD CONSTRAINT "MediaJob_organizationId_Organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;

ALTER TABLE public."Message" ADD CONSTRAINT "Message_chatId_Chat_id_fk" FOREIGN KEY ("chatId") REFERENCES "Chat"(id);

ALTER TABLE public."Message_v2" ADD CONSTRAINT "Message_v2_chatId_Chat_id_fk" FOREIGN KEY ("chatId") REFERENCES "Chat"(id);

ALTER TABLE public."N8nConnection" ADD CONSTRAINT "N8nConnection_organizationId_Organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;

ALTER TABLE public."OAuthConnection" ADD CONSTRAINT "OAuthConnection_organizationId_Organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;

ALTER TABLE public."OrganizationMember" ADD CONSTRAINT "OrganizationMember_organizationId_Organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;

ALTER TABLE public."OrganizationMember" ADD CONSTRAINT "OrganizationMember_userId_User_id_fk" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE CASCADE;

ALTER TABLE public."PasswordResetToken" ADD CONSTRAINT "PasswordResetToken_userId_User_id_fk" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE CASCADE;

ALTER TABLE public."Stream" ADD CONSTRAINT "Stream_chatId_Chat_id_fk" FOREIGN KEY ("chatId") REFERENCES "Chat"(id);

ALTER TABLE public."StudioProject" ADD CONSTRAINT "StudioProject_organizationId_Organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;

ALTER TABLE public."Subscription" ADD CONSTRAINT "Subscription_organizationId_Organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;

ALTER TABLE public."Suggestion" ADD CONSTRAINT "Suggestion_documentId_documentCreatedAt_Document_id_createdAt_f" FOREIGN KEY ("documentId", "documentCreatedAt") REFERENCES "Document"(id, "createdAt");

ALTER TABLE public."Suggestion" ADD CONSTRAINT "Suggestion_userId_User_id_fk" FOREIGN KEY ("userId") REFERENCES "User"(id);

ALTER TABLE public."UsageEvent" ADD CONSTRAINT "UsageEvent_organizationId_Organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE CASCADE;

ALTER TABLE public."UsageEvent" ADD CONSTRAINT "UsageEvent_userId_User_id_fk" FOREIGN KEY ("userId") REFERENCES "User"(id);

ALTER TABLE public."Vote" ADD CONSTRAINT "Vote_chatId_Chat_id_fk" FOREIGN KEY ("chatId") REFERENCES "Chat"(id);

ALTER TABLE public."Vote" ADD CONSTRAINT "Vote_messageId_Message_id_fk" FOREIGN KEY ("messageId") REFERENCES "Message"(id);

ALTER TABLE public."Vote_v2" ADD CONSTRAINT "Vote_v2_chatId_Chat_id_fk" FOREIGN KEY ("chatId") REFERENCES "Chat"(id);

ALTER TABLE public."Vote_v2" ADD CONSTRAINT "Vote_v2_messageId_Message_v2_id_fk" FOREIGN KEY ("messageId") REFERENCES "Message_v2"(id);

ALTER TABLE public."agents" ADD CONSTRAINT "agents_org_id_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE SET NULL;

ALTER TABLE public."integrations" ADD CONSTRAINT "integrations_app_id_fkey" FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE CASCADE;

ALTER TABLE public."media" ADD CONSTRAINT "media_bucket_id_fkey" FOREIGN KEY (bucket_id) REFERENCES storage_buckets(id) ON DELETE SET NULL;

ALTER TABLE public."memberships" ADD CONSTRAINT "memberships_org_id_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;

ALTER TABLE public."memberships" ADD CONSTRAINT "memberships_role_id_fkey" FOREIGN KEY (role_id) REFERENCES roles(id);

ALTER TABLE public."products" ADD CONSTRAINT "products_org_id_fkey" FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE;

ALTER TABLE public."transactions" ADD CONSTRAINT "transactions_wallet_id_fkey" FOREIGN KEY (wallet_id) REFERENCES wallets(id) ON DELETE CASCADE;

CREATE INDEX "AgentMessage_conversationKey_createdAt_idx" ON public."AgentMessage" USING btree ("conversationKey", "createdAt");

CREATE INDEX "Base44AgentSession_org_idx" ON public."Base44AgentSession" USING btree ("organizationId");

CREATE INDEX "BlogPost_status_published_at_idx" ON public."BlogPost" USING btree (status, published_at);

CREATE INDEX "Chat_organizationId_createdAt_idx" ON public."Chat" USING btree ("organizationId", "createdAt");

CREATE INDEX "Document_organizationId_idx" ON public."Document" USING btree ("organizationId");

CREATE INDEX "Invitation_organizationId_idx" ON public."Invitation" USING btree ("organizationId");

CREATE INDEX "MediaJob_organizationId_createdAt_idx" ON public."MediaJob" USING btree ("organizationId", "createdAt");

CREATE INDEX "OAuthConnection_provider_idx" ON public."OAuthConnection" USING btree (provider);

CREATE INDEX "OrganizationMember_userId_idx" ON public."OrganizationMember" USING btree ("userId");

CREATE INDEX "Project_organizationId_idx" ON public."Project" USING btree ("organizationId");

CREATE INDEX "ReferralEvent_code_idx" ON public."ReferralEvent" USING btree (code);

CREATE INDEX "StudioProject_organizationId_idx" ON public."StudioProject" USING btree ("organizationId");

CREATE INDEX "UsageEvent_organizationId_createdAt_idx" ON public."UsageEvent" USING btree ("organizationId", "createdAt");

CREATE INDEX "WebhookEvent_receivedAt_idx" ON public."WebhookEvent" USING btree ("receivedAt");

CREATE INDEX idx_apps_owner ON public.apps USING btree (owner);

CREATE INDEX idx_integrations_app ON public.integrations USING btree (app_id);

CREATE INDEX idx_businesses_industry ON public.zooka_businesses USING btree (industry);

CREATE INDEX idx_businesses_name_trgm ON public.zooka_businesses USING gin (name gin_trgm_ops);

CREATE INDEX idx_products_category ON public.zooka_marketplace_products USING btree (category);

CREATE INDEX idx_products_title_trgm ON public.zooka_marketplace_products USING gin (title gin_trgm_ops);

CREATE INDEX idx_notifications_read ON public.zooka_notifications USING btree (is_read);

CREATE INDEX idx_notifications_user ON public.zooka_notifications USING btree (user_id);

CREATE INDEX idx_orders_status ON public.zooka_orders USING btree (status);

CREATE INDEX idx_orders_user ON public.zooka_orders USING btree (user_id);

CREATE INDEX idx_tasks_status ON public.zooka_tasks USING btree (status);

CREATE INDEX idx_tasks_user ON public.zooka_tasks USING btree (user_id);

CREATE OR REPLACE FUNCTION public.create_notification(p_user_id uuid, p_type character varying, p_title character varying, p_message text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS zooka_notifications
 LANGUAGE plpgsql
AS $function$
DECLARE
  new_notification zooka_notifications;
BEGIN
  INSERT INTO zooka_notifications (user_id, type, title, message, data, is_read, created_at)
  VALUES (p_user_id, p_type, p_title, p_message, p_data, false, NOW())
  RETURNING * INTO new_notification;
  RETURN new_notification;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_dashboard_stats()
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
BEGIN
  RETURN json_build_object(
    'total_products', (SELECT COUNT(*) FROM zooka_marketplace_products WHERE is_active = true),
    'total_businesses', (SELECT COUNT(*) FROM zooka_businesses),
    'total_orders', (SELECT COUNT(*) FROM zooka_orders),
    'pending_orders', (SELECT COUNT(*) FROM zooka_orders WHERE status = 'pending'),
    'total_reviews', (SELECT COUNT(*) FROM zooka_reviews)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_unread_notifications(p_user_id uuid)
 RETURNS SETOF zooka_notifications
 LANGUAGE plpgsql
AS $function$
BEGIN
  RETURN QUERY
  SELECT * FROM zooka_notifications
  WHERE user_id = p_user_id AND is_read = false
  ORDER BY created_at DESC;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_user_orgs()
 RETURNS TABLE(org_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
AS $function$
  SELECT org_id FROM memberships WHERE user_id = auth.uid();
$function$;

CREATE OR REPLACE FUNCTION public.get_user_stats(user_uuid uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  result JSON;
BEGIN
  SELECT json_build_object(
    'orders_count', (SELECT COUNT(*) FROM zooka_orders WHERE user_id = user_uuid),
    'reviews_count', (SELECT COUNT(*) FROM zooka_reviews WHERE user_id = user_uuid),
    'gifts_sent', (SELECT COUNT(*) FROM zooka_gifts WHERE sender_id = user_uuid),
    'gifts_received', (SELECT COUNT(*) FROM zooka_gifts WHERE receiver_id = user_uuid),
    'tasks_count', (SELECT COUNT(*) FROM zooka_tasks WHERE user_id = user_uuid),
    'ai_content_count', (SELECT COUNT(*) FROM zooka_ai_content WHERE user_id = user_uuid)
  ) INTO result;
  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.global_search(search_query text)
 RETURNS json
 LANGUAGE plpgsql
AS $function$
DECLARE
  result JSON;
BEGIN
  SELECT json_build_object(
    'products', (
      SELECT COALESCE(json_agg(p), '[]'::json)
      FROM (SELECT id, title, price, category FROM zooka_marketplace_products 
            WHERE title ILIKE '%' || search_query || '%' LIMIT 10) p
    ),
    'businesses', (
      SELECT COALESCE(json_agg(b), '[]'::json)
      FROM (SELECT id, name, industry FROM zooka_businesses 
            WHERE name ILIKE '%' || search_query || '%' LIMIT 10) b
    )
  ) INTO result;
  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.mark_all_notifications_read(p_user_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
  updated_count INTEGER;
BEGIN
  UPDATE zooka_notifications
  SET is_read = true
  WHERE user_id = p_user_id AND is_read = false;
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  RETURN updated_count;
END;
$function$;

CREATE OR REPLACE FUNCTION public.search_businesses(search_query text)
 RETURNS SETOF zooka_businesses
 LANGUAGE plpgsql
AS $function$
BEGIN
  RETURN QUERY
  SELECT *
  FROM zooka_businesses
  WHERE 
    name ILIKE '%' || search_query || '%'
    OR description ILIKE '%' || search_query || '%'
    OR industry ILIKE '%' || search_query || '%'
  ORDER BY created_at DESC;
END;
$function$;

CREATE OR REPLACE FUNCTION public.search_products(search_query text)
 RETURNS SETOF zooka_marketplace_products
 LANGUAGE plpgsql
AS $function$
BEGIN
  RETURN QUERY
  SELECT *
  FROM zooka_marketplace_products
  WHERE 
    title ILIKE '%' || search_query || '%'
    OR description ILIKE '%' || search_query || '%'
    OR category ILIKE '%' || search_query || '%'
  ORDER BY created_at DESC;
END;
$function$;

ALTER TABLE public."Affiliate" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."AgentMessage" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."Base44AgentSession" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."BlogPost" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."Chat" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."Document" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."GoogleDriveConnection" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."GuestUsage" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."Invitation" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."MediaJob" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."Message" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."Message_v2" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."N8nConnection" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."OAuthConnection" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."Organization" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."OrganizationMember" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."PasswordResetToken" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."Project" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."ReferralEvent" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."Stream" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."StudioProject" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."Subscription" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."Suggestion" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."UsageEvent" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."User" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."Vote" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."Vote_v2" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."WebhookEvent" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."agents" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."ai_jobs" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."apps" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."integration_provider" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."integrations" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."media" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."memberships" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."messages" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."organizations" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."products" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."roles" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."storage_buckets" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."transactions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."wallets" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_activity_logs" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_ai_content" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_bookings" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_businesses" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_contacts" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_conversations" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_gifts" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_landmarks" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_marketplace_products" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_media_files" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_messages" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_notifications" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_orders" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_payments" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_projects" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_reviews" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_settings" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_social_accounts" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_subscriptions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_tasks" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_tickets" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_transactions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_user_profiles_extended" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_users" ENABLE ROW LEVEL SECURITY;

ALTER TABLE public."zooka_wallets" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "agents_insert" ON public."agents" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (((user_id = auth.uid()) AND ((org_id IS NULL) OR (org_id IN ( SELECT get_user_orgs.org_id
   FROM get_user_orgs() get_user_orgs(org_id))))));

CREATE POLICY "agents_select" ON public."agents" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((user_id = auth.uid()) OR (org_id IN ( SELECT get_user_orgs.org_id
   FROM get_user_orgs() get_user_orgs(org_id)))));

CREATE POLICY "agents_update" ON public."agents" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (((user_id = auth.uid()) OR (org_id IN ( SELECT get_user_orgs.org_id
   FROM get_user_orgs() get_user_orgs(org_id))))) WITH CHECK (((user_id = auth.uid()) OR (org_id IN ( SELECT get_user_orgs.org_id
   FROM get_user_orgs() get_user_orgs(org_id)))));

CREATE POLICY "ai_jobs_insert" ON public."ai_jobs" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (((user_id = auth.uid()) OR ((org_id IS NOT NULL) AND (org_id IN ( SELECT get_user_orgs.org_id
   FROM get_user_orgs() get_user_orgs(org_id))))));

CREATE POLICY "ai_jobs_select" ON public."ai_jobs" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((user_id = auth.uid()) OR (org_id IN ( SELECT get_user_orgs.org_id
   FROM get_user_orgs() get_user_orgs(org_id)))));

CREATE POLICY "apps_insert_owner" ON public."apps" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((owner = auth.uid()));

CREATE POLICY "apps_owner_access" ON public."apps" AS PERMISSIVE FOR ALL TO "authenticated" USING ((owner = auth.uid())) WITH CHECK ((owner = auth.uid()));

CREATE POLICY "apps_public_read" ON public."apps" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((visibility = 'public'::text));

CREATE POLICY "provider_read_all" ON public."integration_provider" AS PERMISSIVE FOR SELECT TO PUBLIC USING (true);

CREATE POLICY "integrations_owner" ON public."integrations" AS PERMISSIVE FOR ALL TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM apps
  WHERE ((apps.id = integrations.app_id) AND (apps.owner = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM apps
  WHERE ((apps.id = integrations.app_id) AND (apps.owner = auth.uid())))));

CREATE POLICY "allow_edge_on_media" ON public."media" AS PERMISSIVE FOR ALL TO PUBLIC USING ((((auth.jwt() ->> 'role'::text) = 'service_role'::text) OR ((auth.jwt() ->> 'is_edge'::text) = 'true'::text))) WITH CHECK ((((auth.jwt() ->> 'role'::text) = 'service_role'::text) OR ((auth.jwt() ->> 'is_edge'::text) = 'true'::text)));

CREATE POLICY "media_insert" ON public."media" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((((owner_type = 'user'::text) AND (owner_id = auth.uid())) OR ((owner_type = 'org'::text) AND (owner_id IN ( SELECT get_user_orgs.org_id
   FROM get_user_orgs() get_user_orgs(org_id))))));

CREATE POLICY "media_owner_delete" ON public."media" AS PERMISSIVE FOR DELETE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = owner_id));

CREATE POLICY "media_owner_insert" ON public."media" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((( SELECT auth.uid() AS uid) = owner_id));

CREATE POLICY "media_owner_select" ON public."media" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((( SELECT auth.uid() AS uid) = owner_id));

CREATE POLICY "media_owner_update" ON public."media" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = owner_id)) WITH CHECK ((( SELECT auth.uid() AS uid) = owner_id));

CREATE POLICY "media_select" ON public."media" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((((owner_type = 'user'::text) AND (owner_id = auth.uid())) OR ((owner_type = 'org'::text) AND (owner_id IN ( SELECT get_user_orgs.org_id
   FROM get_user_orgs() get_user_orgs(org_id))))));

CREATE POLICY "memberships_user_insert" ON public."memberships" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((user_id = auth.uid()));

CREATE POLICY "memberships_user_select" ON public."memberships" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((user_id = auth.uid()));

CREATE POLICY "messages_insert" ON public."messages" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((((channel ~~ 'org:%'::text) AND ((split_part(channel, ':'::text, 2))::uuid IN ( SELECT get_user_orgs.org_id
   FROM get_user_orgs() get_user_orgs(org_id)))) OR ((channel ~~ 'user:%'::text) AND ((split_part(channel, ':'::text, 2))::uuid = auth.uid()))));

CREATE POLICY "messages_select" ON public."messages" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((((channel ~~ 'org:%'::text) AND ((split_part(channel, ':'::text, 2))::uuid IN ( SELECT get_user_orgs.org_id
   FROM get_user_orgs() get_user_orgs(org_id)))) OR ((channel ~~ 'user:%'::text) AND ((split_part(channel, ':'::text, 2))::uuid = auth.uid()))));

CREATE POLICY "products_org_delete" ON public."products" AS PERMISSIVE FOR DELETE TO "authenticated" USING ((org_id IN ( SELECT get_user_orgs.org_id
   FROM get_user_orgs() get_user_orgs(org_id))));

CREATE POLICY "products_org_insert" ON public."products" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((org_id IN ( SELECT get_user_orgs.org_id
   FROM get_user_orgs() get_user_orgs(org_id))));

CREATE POLICY "products_org_select" ON public."products" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((org_id IN ( SELECT get_user_orgs.org_id
   FROM get_user_orgs() get_user_orgs(org_id))));

CREATE POLICY "products_org_update" ON public."products" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ((org_id IN ( SELECT get_user_orgs.org_id
   FROM get_user_orgs() get_user_orgs(org_id)))) WITH CHECK ((org_id IN ( SELECT get_user_orgs.org_id
   FROM get_user_orgs() get_user_orgs(org_id))));

CREATE POLICY "storage_buckets_insert" ON public."storage_buckets" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (true);

CREATE POLICY "storage_buckets_select" ON public."storage_buckets" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);

CREATE POLICY "transactions_insert" ON public."transactions" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((wallet_id IN ( SELECT wallets.id
   FROM wallets
  WHERE (((wallets.owner_type = 'user'::text) AND (wallets.owner_id = auth.uid())) OR ((wallets.owner_type = 'org'::text) AND (wallets.owner_id IN ( SELECT get_user_orgs.org_id
           FROM get_user_orgs() get_user_orgs(org_id)))) OR ((wallets.owner_type = 'agent'::text) AND (wallets.owner_id IN ( SELECT agents.id
           FROM agents
          WHERE (agents.user_id = auth.uid()))))))));

CREATE POLICY "transactions_select" ON public."transactions" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((wallet_id IN ( SELECT wallets.id
   FROM wallets
  WHERE (((wallets.owner_type = 'user'::text) AND (wallets.owner_id = auth.uid())) OR ((wallets.owner_type = 'org'::text) AND (wallets.owner_id IN ( SELECT get_user_orgs.org_id
           FROM get_user_orgs() get_user_orgs(org_id)))) OR ((wallets.owner_type = 'agent'::text) AND (wallets.owner_id IN ( SELECT agents.id
           FROM agents
          WHERE (agents.user_id = auth.uid()))))))));

CREATE POLICY "wallets_insert" ON public."wallets" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((((owner_type = 'user'::text) AND (owner_id = auth.uid())) OR ((owner_type = 'org'::text) AND (owner_id IN ( SELECT get_user_orgs.org_id
   FROM get_user_orgs() get_user_orgs(org_id)))) OR ((owner_type = 'agent'::text) AND (owner_id IN ( SELECT agents.id
   FROM agents
  WHERE (agents.user_id = auth.uid()))))));

CREATE POLICY "wallets_select" ON public."wallets" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((((owner_type = 'user'::text) AND (owner_id = auth.uid())) OR ((owner_type = 'org'::text) AND (owner_id IN ( SELECT get_user_orgs.org_id
   FROM get_user_orgs() get_user_orgs(org_id)))) OR ((owner_type = 'agent'::text) AND (owner_id IN ( SELECT agents.id
   FROM agents
  WHERE (agents.user_id = auth.uid()))))));

CREATE POLICY "Users can view own activity" ON public."zooka_activity_logs" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "Users can manage own AI content" ON public."zooka_ai_content" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "Public businesses are viewable" ON public."zooka_businesses" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((is_verified = true));

CREATE POLICY "Users can manage own businesses" ON public."zooka_businesses" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = owner_id));

CREATE POLICY "Users can view own conversations" ON public."zooka_conversations" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = ANY (participants)));

CREATE POLICY "Users can send gifts" ON public."zooka_gifts" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = sender_id));

CREATE POLICY "Users can view received gifts" ON public."zooka_gifts" AS PERMISSIVE FOR SELECT TO PUBLIC USING (((auth.uid() = recipient_id) OR (auth.uid() = sender_id)));

CREATE POLICY "Anyone can view products" ON public."zooka_marketplace_products" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((is_active = true));

CREATE POLICY "Public files are viewable" ON public."zooka_media_files" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((is_public = true));

CREATE POLICY "Users can manage own files" ON public."zooka_media_files" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "Users can view own notifications" ON public."zooka_notifications" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "Users can create orders" ON public."zooka_orders" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users can view own orders" ON public."zooka_orders" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "zooka_orders_owner_delete" ON public."zooka_orders" AS PERMISSIVE FOR DELETE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "zooka_orders_owner_insert" ON public."zooka_orders" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "zooka_orders_owner_select" ON public."zooka_orders" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "zooka_orders_owner_update" ON public."zooka_orders" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id)) WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "Users can view own payments" ON public."zooka_payments" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "Anyone can view reviews" ON public."zooka_reviews" AS PERMISSIVE FOR SELECT TO PUBLIC USING (true);

CREATE POLICY "Users can create reviews" ON public."zooka_reviews" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users can update own reviews" ON public."zooka_reviews" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "Users can manage own social accounts" ON public."zooka_social_accounts" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "Users can view own subscriptions" ON public."zooka_subscriptions" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "Users can manage own tasks" ON public."zooka_tasks" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "allow_edge_on_zooka_tasks" ON public."zooka_tasks" AS PERMISSIVE FOR ALL TO PUBLIC USING ((((auth.jwt() ->> 'role'::text) = 'service_role'::text) OR ((auth.jwt() ->> 'is_edge'::text) = 'true'::text))) WITH CHECK ((((auth.jwt() ->> 'role'::text) = 'service_role'::text) OR ((auth.jwt() ->> 'is_edge'::text) = 'true'::text)));

CREATE POLICY "zooka_tasks_owner_delete" ON public."zooka_tasks" AS PERMISSIVE FOR DELETE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "zooka_tasks_owner_insert" ON public."zooka_tasks" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "zooka_tasks_owner_select" ON public."zooka_tasks" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "zooka_tasks_owner_update" ON public."zooka_tasks" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ((( SELECT auth.uid() AS uid) = user_id)) WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

CREATE POLICY "Users can insert own profile" ON public."zooka_user_profiles_extended" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));

CREATE POLICY "Users can update own profile" ON public."zooka_user_profiles_extended" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = user_id));

CREATE POLICY "Users can view own profile" ON public."zooka_user_profiles_extended" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));

GRANT DELETE ON TABLE public."Affiliate" TO "anon";

GRANT INSERT ON TABLE public."Affiliate" TO "anon";

GRANT REFERENCES ON TABLE public."Affiliate" TO "anon";

GRANT SELECT ON TABLE public."Affiliate" TO "anon";

GRANT TRIGGER ON TABLE public."Affiliate" TO "anon";

GRANT TRUNCATE ON TABLE public."Affiliate" TO "anon";

GRANT UPDATE ON TABLE public."Affiliate" TO "anon";

GRANT DELETE ON TABLE public."Affiliate" TO "authenticated";

GRANT INSERT ON TABLE public."Affiliate" TO "authenticated";

GRANT REFERENCES ON TABLE public."Affiliate" TO "authenticated";

GRANT SELECT ON TABLE public."Affiliate" TO "authenticated";

GRANT TRIGGER ON TABLE public."Affiliate" TO "authenticated";

GRANT TRUNCATE ON TABLE public."Affiliate" TO "authenticated";

GRANT UPDATE ON TABLE public."Affiliate" TO "authenticated";

GRANT DELETE ON TABLE public."Affiliate" TO "service_role";

GRANT INSERT ON TABLE public."Affiliate" TO "service_role";

GRANT REFERENCES ON TABLE public."Affiliate" TO "service_role";

GRANT SELECT ON TABLE public."Affiliate" TO "service_role";

GRANT TRIGGER ON TABLE public."Affiliate" TO "service_role";

GRANT TRUNCATE ON TABLE public."Affiliate" TO "service_role";

GRANT UPDATE ON TABLE public."Affiliate" TO "service_role";

GRANT DELETE ON TABLE public."AgentMessage" TO "anon";

GRANT INSERT ON TABLE public."AgentMessage" TO "anon";

GRANT REFERENCES ON TABLE public."AgentMessage" TO "anon";

GRANT SELECT ON TABLE public."AgentMessage" TO "anon";

GRANT TRIGGER ON TABLE public."AgentMessage" TO "anon";

GRANT TRUNCATE ON TABLE public."AgentMessage" TO "anon";

GRANT UPDATE ON TABLE public."AgentMessage" TO "anon";

GRANT DELETE ON TABLE public."AgentMessage" TO "authenticated";

GRANT INSERT ON TABLE public."AgentMessage" TO "authenticated";

GRANT REFERENCES ON TABLE public."AgentMessage" TO "authenticated";

GRANT SELECT ON TABLE public."AgentMessage" TO "authenticated";

GRANT TRIGGER ON TABLE public."AgentMessage" TO "authenticated";

GRANT TRUNCATE ON TABLE public."AgentMessage" TO "authenticated";

GRANT UPDATE ON TABLE public."AgentMessage" TO "authenticated";

GRANT DELETE ON TABLE public."AgentMessage" TO "service_role";

GRANT INSERT ON TABLE public."AgentMessage" TO "service_role";

GRANT REFERENCES ON TABLE public."AgentMessage" TO "service_role";

GRANT SELECT ON TABLE public."AgentMessage" TO "service_role";

GRANT TRIGGER ON TABLE public."AgentMessage" TO "service_role";

GRANT TRUNCATE ON TABLE public."AgentMessage" TO "service_role";

GRANT UPDATE ON TABLE public."AgentMessage" TO "service_role";

GRANT DELETE ON TABLE public."Base44AgentSession" TO "anon";

GRANT INSERT ON TABLE public."Base44AgentSession" TO "anon";

GRANT REFERENCES ON TABLE public."Base44AgentSession" TO "anon";

GRANT SELECT ON TABLE public."Base44AgentSession" TO "anon";

GRANT TRIGGER ON TABLE public."Base44AgentSession" TO "anon";

GRANT TRUNCATE ON TABLE public."Base44AgentSession" TO "anon";

GRANT UPDATE ON TABLE public."Base44AgentSession" TO "anon";

GRANT DELETE ON TABLE public."Base44AgentSession" TO "authenticated";

GRANT INSERT ON TABLE public."Base44AgentSession" TO "authenticated";

GRANT REFERENCES ON TABLE public."Base44AgentSession" TO "authenticated";

GRANT SELECT ON TABLE public."Base44AgentSession" TO "authenticated";

GRANT TRIGGER ON TABLE public."Base44AgentSession" TO "authenticated";

GRANT TRUNCATE ON TABLE public."Base44AgentSession" TO "authenticated";

GRANT UPDATE ON TABLE public."Base44AgentSession" TO "authenticated";

GRANT DELETE ON TABLE public."Base44AgentSession" TO "service_role";

GRANT INSERT ON TABLE public."Base44AgentSession" TO "service_role";

GRANT REFERENCES ON TABLE public."Base44AgentSession" TO "service_role";

GRANT SELECT ON TABLE public."Base44AgentSession" TO "service_role";

GRANT TRIGGER ON TABLE public."Base44AgentSession" TO "service_role";

GRANT TRUNCATE ON TABLE public."Base44AgentSession" TO "service_role";

GRANT UPDATE ON TABLE public."Base44AgentSession" TO "service_role";

GRANT DELETE ON TABLE public."BlogPost" TO "service_role";

GRANT INSERT ON TABLE public."BlogPost" TO "service_role";

GRANT REFERENCES ON TABLE public."BlogPost" TO "service_role";

GRANT SELECT ON TABLE public."BlogPost" TO "service_role";

GRANT TRIGGER ON TABLE public."BlogPost" TO "service_role";

GRANT TRUNCATE ON TABLE public."BlogPost" TO "service_role";

GRANT UPDATE ON TABLE public."BlogPost" TO "service_role";

GRANT DELETE ON TABLE public."Chat" TO "anon";

GRANT INSERT ON TABLE public."Chat" TO "anon";

GRANT REFERENCES ON TABLE public."Chat" TO "anon";

GRANT SELECT ON TABLE public."Chat" TO "anon";

GRANT TRIGGER ON TABLE public."Chat" TO "anon";

GRANT TRUNCATE ON TABLE public."Chat" TO "anon";

GRANT UPDATE ON TABLE public."Chat" TO "anon";

GRANT DELETE ON TABLE public."Chat" TO "authenticated";

GRANT INSERT ON TABLE public."Chat" TO "authenticated";

GRANT REFERENCES ON TABLE public."Chat" TO "authenticated";

GRANT SELECT ON TABLE public."Chat" TO "authenticated";

GRANT TRIGGER ON TABLE public."Chat" TO "authenticated";

GRANT TRUNCATE ON TABLE public."Chat" TO "authenticated";

GRANT UPDATE ON TABLE public."Chat" TO "authenticated";

GRANT DELETE ON TABLE public."Chat" TO "service_role";

GRANT INSERT ON TABLE public."Chat" TO "service_role";

GRANT REFERENCES ON TABLE public."Chat" TO "service_role";

GRANT SELECT ON TABLE public."Chat" TO "service_role";

GRANT TRIGGER ON TABLE public."Chat" TO "service_role";

GRANT TRUNCATE ON TABLE public."Chat" TO "service_role";

GRANT UPDATE ON TABLE public."Chat" TO "service_role";

GRANT DELETE ON TABLE public."Document" TO "anon";

GRANT INSERT ON TABLE public."Document" TO "anon";

GRANT REFERENCES ON TABLE public."Document" TO "anon";

GRANT SELECT ON TABLE public."Document" TO "anon";

GRANT TRIGGER ON TABLE public."Document" TO "anon";

GRANT TRUNCATE ON TABLE public."Document" TO "anon";

GRANT UPDATE ON TABLE public."Document" TO "anon";

GRANT DELETE ON TABLE public."Document" TO "authenticated";

GRANT INSERT ON TABLE public."Document" TO "authenticated";

GRANT REFERENCES ON TABLE public."Document" TO "authenticated";

GRANT SELECT ON TABLE public."Document" TO "authenticated";

GRANT TRIGGER ON TABLE public."Document" TO "authenticated";

GRANT TRUNCATE ON TABLE public."Document" TO "authenticated";

GRANT UPDATE ON TABLE public."Document" TO "authenticated";

GRANT DELETE ON TABLE public."Document" TO "service_role";

GRANT INSERT ON TABLE public."Document" TO "service_role";

GRANT REFERENCES ON TABLE public."Document" TO "service_role";

GRANT SELECT ON TABLE public."Document" TO "service_role";

GRANT TRIGGER ON TABLE public."Document" TO "service_role";

GRANT TRUNCATE ON TABLE public."Document" TO "service_role";

GRANT UPDATE ON TABLE public."Document" TO "service_role";

GRANT DELETE ON TABLE public."GoogleDriveConnection" TO "anon";

GRANT INSERT ON TABLE public."GoogleDriveConnection" TO "anon";

GRANT REFERENCES ON TABLE public."GoogleDriveConnection" TO "anon";

GRANT SELECT ON TABLE public."GoogleDriveConnection" TO "anon";

GRANT TRIGGER ON TABLE public."GoogleDriveConnection" TO "anon";

GRANT TRUNCATE ON TABLE public."GoogleDriveConnection" TO "anon";

GRANT UPDATE ON TABLE public."GoogleDriveConnection" TO "anon";

GRANT DELETE ON TABLE public."GoogleDriveConnection" TO "authenticated";

GRANT INSERT ON TABLE public."GoogleDriveConnection" TO "authenticated";

GRANT REFERENCES ON TABLE public."GoogleDriveConnection" TO "authenticated";

GRANT SELECT ON TABLE public."GoogleDriveConnection" TO "authenticated";

GRANT TRIGGER ON TABLE public."GoogleDriveConnection" TO "authenticated";

GRANT TRUNCATE ON TABLE public."GoogleDriveConnection" TO "authenticated";

GRANT UPDATE ON TABLE public."GoogleDriveConnection" TO "authenticated";

GRANT DELETE ON TABLE public."GoogleDriveConnection" TO "service_role";

GRANT INSERT ON TABLE public."GoogleDriveConnection" TO "service_role";

GRANT REFERENCES ON TABLE public."GoogleDriveConnection" TO "service_role";

GRANT SELECT ON TABLE public."GoogleDriveConnection" TO "service_role";

GRANT TRIGGER ON TABLE public."GoogleDriveConnection" TO "service_role";

GRANT TRUNCATE ON TABLE public."GoogleDriveConnection" TO "service_role";

GRANT UPDATE ON TABLE public."GoogleDriveConnection" TO "service_role";

GRANT DELETE ON TABLE public."GuestUsage" TO "anon";

GRANT INSERT ON TABLE public."GuestUsage" TO "anon";

GRANT REFERENCES ON TABLE public."GuestUsage" TO "anon";

GRANT SELECT ON TABLE public."GuestUsage" TO "anon";

GRANT TRIGGER ON TABLE public."GuestUsage" TO "anon";

GRANT TRUNCATE ON TABLE public."GuestUsage" TO "anon";

GRANT UPDATE ON TABLE public."GuestUsage" TO "anon";

GRANT DELETE ON TABLE public."GuestUsage" TO "authenticated";

GRANT INSERT ON TABLE public."GuestUsage" TO "authenticated";

GRANT REFERENCES ON TABLE public."GuestUsage" TO "authenticated";

GRANT SELECT ON TABLE public."GuestUsage" TO "authenticated";

GRANT TRIGGER ON TABLE public."GuestUsage" TO "authenticated";

GRANT TRUNCATE ON TABLE public."GuestUsage" TO "authenticated";

GRANT UPDATE ON TABLE public."GuestUsage" TO "authenticated";

GRANT DELETE ON TABLE public."GuestUsage" TO "service_role";

GRANT INSERT ON TABLE public."GuestUsage" TO "service_role";

GRANT REFERENCES ON TABLE public."GuestUsage" TO "service_role";

GRANT SELECT ON TABLE public."GuestUsage" TO "service_role";

GRANT TRIGGER ON TABLE public."GuestUsage" TO "service_role";

GRANT TRUNCATE ON TABLE public."GuestUsage" TO "service_role";

GRANT UPDATE ON TABLE public."GuestUsage" TO "service_role";

GRANT DELETE ON TABLE public."Invitation" TO "anon";

GRANT INSERT ON TABLE public."Invitation" TO "anon";

GRANT REFERENCES ON TABLE public."Invitation" TO "anon";

GRANT SELECT ON TABLE public."Invitation" TO "anon";

GRANT TRIGGER ON TABLE public."Invitation" TO "anon";

GRANT TRUNCATE ON TABLE public."Invitation" TO "anon";

GRANT UPDATE ON TABLE public."Invitation" TO "anon";

GRANT DELETE ON TABLE public."Invitation" TO "authenticated";

GRANT INSERT ON TABLE public."Invitation" TO "authenticated";

GRANT REFERENCES ON TABLE public."Invitation" TO "authenticated";

GRANT SELECT ON TABLE public."Invitation" TO "authenticated";

GRANT TRIGGER ON TABLE public."Invitation" TO "authenticated";

GRANT TRUNCATE ON TABLE public."Invitation" TO "authenticated";

GRANT UPDATE ON TABLE public."Invitation" TO "authenticated";

GRANT DELETE ON TABLE public."Invitation" TO "service_role";

GRANT INSERT ON TABLE public."Invitation" TO "service_role";

GRANT REFERENCES ON TABLE public."Invitation" TO "service_role";

GRANT SELECT ON TABLE public."Invitation" TO "service_role";

GRANT TRIGGER ON TABLE public."Invitation" TO "service_role";

GRANT TRUNCATE ON TABLE public."Invitation" TO "service_role";

GRANT UPDATE ON TABLE public."Invitation" TO "service_role";

GRANT DELETE ON TABLE public."MediaJob" TO "anon";

GRANT INSERT ON TABLE public."MediaJob" TO "anon";

GRANT REFERENCES ON TABLE public."MediaJob" TO "anon";

GRANT SELECT ON TABLE public."MediaJob" TO "anon";

GRANT TRIGGER ON TABLE public."MediaJob" TO "anon";

GRANT TRUNCATE ON TABLE public."MediaJob" TO "anon";

GRANT UPDATE ON TABLE public."MediaJob" TO "anon";

GRANT DELETE ON TABLE public."MediaJob" TO "authenticated";

GRANT INSERT ON TABLE public."MediaJob" TO "authenticated";

GRANT REFERENCES ON TABLE public."MediaJob" TO "authenticated";

GRANT SELECT ON TABLE public."MediaJob" TO "authenticated";

GRANT TRIGGER ON TABLE public."MediaJob" TO "authenticated";

GRANT TRUNCATE ON TABLE public."MediaJob" TO "authenticated";

GRANT UPDATE ON TABLE public."MediaJob" TO "authenticated";

GRANT DELETE ON TABLE public."MediaJob" TO "service_role";

GRANT INSERT ON TABLE public."MediaJob" TO "service_role";

GRANT REFERENCES ON TABLE public."MediaJob" TO "service_role";

GRANT SELECT ON TABLE public."MediaJob" TO "service_role";

GRANT TRIGGER ON TABLE public."MediaJob" TO "service_role";

GRANT TRUNCATE ON TABLE public."MediaJob" TO "service_role";

GRANT UPDATE ON TABLE public."MediaJob" TO "service_role";

GRANT DELETE ON TABLE public."Message" TO "anon";

GRANT INSERT ON TABLE public."Message" TO "anon";

GRANT REFERENCES ON TABLE public."Message" TO "anon";

GRANT SELECT ON TABLE public."Message" TO "anon";

GRANT TRIGGER ON TABLE public."Message" TO "anon";

GRANT TRUNCATE ON TABLE public."Message" TO "anon";

GRANT UPDATE ON TABLE public."Message" TO "anon";

GRANT DELETE ON TABLE public."Message" TO "authenticated";

GRANT INSERT ON TABLE public."Message" TO "authenticated";

GRANT REFERENCES ON TABLE public."Message" TO "authenticated";

GRANT SELECT ON TABLE public."Message" TO "authenticated";

GRANT TRIGGER ON TABLE public."Message" TO "authenticated";

GRANT TRUNCATE ON TABLE public."Message" TO "authenticated";

GRANT UPDATE ON TABLE public."Message" TO "authenticated";

GRANT DELETE ON TABLE public."Message" TO "service_role";

GRANT INSERT ON TABLE public."Message" TO "service_role";

GRANT REFERENCES ON TABLE public."Message" TO "service_role";

GRANT SELECT ON TABLE public."Message" TO "service_role";

GRANT TRIGGER ON TABLE public."Message" TO "service_role";

GRANT TRUNCATE ON TABLE public."Message" TO "service_role";

GRANT UPDATE ON TABLE public."Message" TO "service_role";

GRANT DELETE ON TABLE public."Message_v2" TO "anon";

GRANT INSERT ON TABLE public."Message_v2" TO "anon";

GRANT REFERENCES ON TABLE public."Message_v2" TO "anon";

GRANT SELECT ON TABLE public."Message_v2" TO "anon";

GRANT TRIGGER ON TABLE public."Message_v2" TO "anon";

GRANT TRUNCATE ON TABLE public."Message_v2" TO "anon";

GRANT UPDATE ON TABLE public."Message_v2" TO "anon";

GRANT DELETE ON TABLE public."Message_v2" TO "authenticated";

GRANT INSERT ON TABLE public."Message_v2" TO "authenticated";

GRANT REFERENCES ON TABLE public."Message_v2" TO "authenticated";

GRANT SELECT ON TABLE public."Message_v2" TO "authenticated";

GRANT TRIGGER ON TABLE public."Message_v2" TO "authenticated";

GRANT TRUNCATE ON TABLE public."Message_v2" TO "authenticated";

GRANT UPDATE ON TABLE public."Message_v2" TO "authenticated";

GRANT DELETE ON TABLE public."Message_v2" TO "service_role";

GRANT INSERT ON TABLE public."Message_v2" TO "service_role";

GRANT REFERENCES ON TABLE public."Message_v2" TO "service_role";

GRANT SELECT ON TABLE public."Message_v2" TO "service_role";

GRANT TRIGGER ON TABLE public."Message_v2" TO "service_role";

GRANT TRUNCATE ON TABLE public."Message_v2" TO "service_role";

GRANT UPDATE ON TABLE public."Message_v2" TO "service_role";

GRANT DELETE ON TABLE public."N8nConnection" TO "anon";

GRANT INSERT ON TABLE public."N8nConnection" TO "anon";

GRANT REFERENCES ON TABLE public."N8nConnection" TO "anon";

GRANT SELECT ON TABLE public."N8nConnection" TO "anon";

GRANT TRIGGER ON TABLE public."N8nConnection" TO "anon";

GRANT TRUNCATE ON TABLE public."N8nConnection" TO "anon";

GRANT UPDATE ON TABLE public."N8nConnection" TO "anon";

GRANT DELETE ON TABLE public."N8nConnection" TO "authenticated";

GRANT INSERT ON TABLE public."N8nConnection" TO "authenticated";

GRANT REFERENCES ON TABLE public."N8nConnection" TO "authenticated";

GRANT SELECT ON TABLE public."N8nConnection" TO "authenticated";

GRANT TRIGGER ON TABLE public."N8nConnection" TO "authenticated";

GRANT TRUNCATE ON TABLE public."N8nConnection" TO "authenticated";

GRANT UPDATE ON TABLE public."N8nConnection" TO "authenticated";

GRANT DELETE ON TABLE public."N8nConnection" TO "service_role";

GRANT INSERT ON TABLE public."N8nConnection" TO "service_role";

GRANT REFERENCES ON TABLE public."N8nConnection" TO "service_role";

GRANT SELECT ON TABLE public."N8nConnection" TO "service_role";

GRANT TRIGGER ON TABLE public."N8nConnection" TO "service_role";

GRANT TRUNCATE ON TABLE public."N8nConnection" TO "service_role";

GRANT UPDATE ON TABLE public."N8nConnection" TO "service_role";

GRANT DELETE ON TABLE public."OAuthConnection" TO "anon";

GRANT INSERT ON TABLE public."OAuthConnection" TO "anon";

GRANT REFERENCES ON TABLE public."OAuthConnection" TO "anon";

GRANT SELECT ON TABLE public."OAuthConnection" TO "anon";

GRANT TRIGGER ON TABLE public."OAuthConnection" TO "anon";

GRANT TRUNCATE ON TABLE public."OAuthConnection" TO "anon";

GRANT UPDATE ON TABLE public."OAuthConnection" TO "anon";

GRANT DELETE ON TABLE public."OAuthConnection" TO "authenticated";

GRANT INSERT ON TABLE public."OAuthConnection" TO "authenticated";

GRANT REFERENCES ON TABLE public."OAuthConnection" TO "authenticated";

GRANT SELECT ON TABLE public."OAuthConnection" TO "authenticated";

GRANT TRIGGER ON TABLE public."OAuthConnection" TO "authenticated";

GRANT TRUNCATE ON TABLE public."OAuthConnection" TO "authenticated";

GRANT UPDATE ON TABLE public."OAuthConnection" TO "authenticated";

GRANT DELETE ON TABLE public."OAuthConnection" TO "service_role";

GRANT INSERT ON TABLE public."OAuthConnection" TO "service_role";

GRANT REFERENCES ON TABLE public."OAuthConnection" TO "service_role";

GRANT SELECT ON TABLE public."OAuthConnection" TO "service_role";

GRANT TRIGGER ON TABLE public."OAuthConnection" TO "service_role";

GRANT TRUNCATE ON TABLE public."OAuthConnection" TO "service_role";

GRANT UPDATE ON TABLE public."OAuthConnection" TO "service_role";

GRANT DELETE ON TABLE public."Organization" TO "anon";

GRANT INSERT ON TABLE public."Organization" TO "anon";

GRANT REFERENCES ON TABLE public."Organization" TO "anon";

GRANT SELECT ON TABLE public."Organization" TO "anon";

GRANT TRIGGER ON TABLE public."Organization" TO "anon";

GRANT TRUNCATE ON TABLE public."Organization" TO "anon";

GRANT UPDATE ON TABLE public."Organization" TO "anon";

GRANT DELETE ON TABLE public."Organization" TO "authenticated";

GRANT INSERT ON TABLE public."Organization" TO "authenticated";

GRANT REFERENCES ON TABLE public."Organization" TO "authenticated";

GRANT SELECT ON TABLE public."Organization" TO "authenticated";

GRANT TRIGGER ON TABLE public."Organization" TO "authenticated";

GRANT TRUNCATE ON TABLE public."Organization" TO "authenticated";

GRANT UPDATE ON TABLE public."Organization" TO "authenticated";

GRANT DELETE ON TABLE public."Organization" TO "service_role";

GRANT INSERT ON TABLE public."Organization" TO "service_role";

GRANT REFERENCES ON TABLE public."Organization" TO "service_role";

GRANT SELECT ON TABLE public."Organization" TO "service_role";

GRANT TRIGGER ON TABLE public."Organization" TO "service_role";

GRANT TRUNCATE ON TABLE public."Organization" TO "service_role";

GRANT UPDATE ON TABLE public."Organization" TO "service_role";

GRANT DELETE ON TABLE public."OrganizationMember" TO "anon";

GRANT INSERT ON TABLE public."OrganizationMember" TO "anon";

GRANT REFERENCES ON TABLE public."OrganizationMember" TO "anon";

GRANT SELECT ON TABLE public."OrganizationMember" TO "anon";

GRANT TRIGGER ON TABLE public."OrganizationMember" TO "anon";

GRANT TRUNCATE ON TABLE public."OrganizationMember" TO "anon";

GRANT UPDATE ON TABLE public."OrganizationMember" TO "anon";

GRANT DELETE ON TABLE public."OrganizationMember" TO "authenticated";

GRANT INSERT ON TABLE public."OrganizationMember" TO "authenticated";

GRANT REFERENCES ON TABLE public."OrganizationMember" TO "authenticated";

GRANT SELECT ON TABLE public."OrganizationMember" TO "authenticated";

GRANT TRIGGER ON TABLE public."OrganizationMember" TO "authenticated";

GRANT TRUNCATE ON TABLE public."OrganizationMember" TO "authenticated";

GRANT UPDATE ON TABLE public."OrganizationMember" TO "authenticated";

GRANT DELETE ON TABLE public."OrganizationMember" TO "service_role";

GRANT INSERT ON TABLE public."OrganizationMember" TO "service_role";

GRANT REFERENCES ON TABLE public."OrganizationMember" TO "service_role";

GRANT SELECT ON TABLE public."OrganizationMember" TO "service_role";

GRANT TRIGGER ON TABLE public."OrganizationMember" TO "service_role";

GRANT TRUNCATE ON TABLE public."OrganizationMember" TO "service_role";

GRANT UPDATE ON TABLE public."OrganizationMember" TO "service_role";

GRANT DELETE ON TABLE public."PasswordResetToken" TO "anon";

GRANT INSERT ON TABLE public."PasswordResetToken" TO "anon";

GRANT REFERENCES ON TABLE public."PasswordResetToken" TO "anon";

GRANT SELECT ON TABLE public."PasswordResetToken" TO "anon";

GRANT TRIGGER ON TABLE public."PasswordResetToken" TO "anon";

GRANT TRUNCATE ON TABLE public."PasswordResetToken" TO "anon";

GRANT UPDATE ON TABLE public."PasswordResetToken" TO "anon";

GRANT DELETE ON TABLE public."PasswordResetToken" TO "authenticated";

GRANT INSERT ON TABLE public."PasswordResetToken" TO "authenticated";

GRANT REFERENCES ON TABLE public."PasswordResetToken" TO "authenticated";

GRANT SELECT ON TABLE public."PasswordResetToken" TO "authenticated";

GRANT TRIGGER ON TABLE public."PasswordResetToken" TO "authenticated";

GRANT TRUNCATE ON TABLE public."PasswordResetToken" TO "authenticated";

GRANT UPDATE ON TABLE public."PasswordResetToken" TO "authenticated";

GRANT DELETE ON TABLE public."PasswordResetToken" TO "service_role";

GRANT INSERT ON TABLE public."PasswordResetToken" TO "service_role";

GRANT REFERENCES ON TABLE public."PasswordResetToken" TO "service_role";

GRANT SELECT ON TABLE public."PasswordResetToken" TO "service_role";

GRANT TRIGGER ON TABLE public."PasswordResetToken" TO "service_role";

GRANT TRUNCATE ON TABLE public."PasswordResetToken" TO "service_role";

GRANT UPDATE ON TABLE public."PasswordResetToken" TO "service_role";

GRANT DELETE ON TABLE public."Project" TO "anon";

GRANT INSERT ON TABLE public."Project" TO "anon";

GRANT REFERENCES ON TABLE public."Project" TO "anon";

GRANT SELECT ON TABLE public."Project" TO "anon";

GRANT TRIGGER ON TABLE public."Project" TO "anon";

GRANT TRUNCATE ON TABLE public."Project" TO "anon";

GRANT UPDATE ON TABLE public."Project" TO "anon";

GRANT DELETE ON TABLE public."Project" TO "authenticated";

GRANT INSERT ON TABLE public."Project" TO "authenticated";

GRANT REFERENCES ON TABLE public."Project" TO "authenticated";

GRANT SELECT ON TABLE public."Project" TO "authenticated";

GRANT TRIGGER ON TABLE public."Project" TO "authenticated";

GRANT TRUNCATE ON TABLE public."Project" TO "authenticated";

GRANT UPDATE ON TABLE public."Project" TO "authenticated";

GRANT DELETE ON TABLE public."Project" TO "service_role";

GRANT INSERT ON TABLE public."Project" TO "service_role";

GRANT REFERENCES ON TABLE public."Project" TO "service_role";

GRANT SELECT ON TABLE public."Project" TO "service_role";

GRANT TRIGGER ON TABLE public."Project" TO "service_role";

GRANT TRUNCATE ON TABLE public."Project" TO "service_role";

GRANT UPDATE ON TABLE public."Project" TO "service_role";

GRANT DELETE ON TABLE public."ReferralEvent" TO "anon";

GRANT INSERT ON TABLE public."ReferralEvent" TO "anon";

GRANT REFERENCES ON TABLE public."ReferralEvent" TO "anon";

GRANT SELECT ON TABLE public."ReferralEvent" TO "anon";

GRANT TRIGGER ON TABLE public."ReferralEvent" TO "anon";

GRANT TRUNCATE ON TABLE public."ReferralEvent" TO "anon";

GRANT UPDATE ON TABLE public."ReferralEvent" TO "anon";

GRANT DELETE ON TABLE public."ReferralEvent" TO "authenticated";

GRANT INSERT ON TABLE public."ReferralEvent" TO "authenticated";

GRANT REFERENCES ON TABLE public."ReferralEvent" TO "authenticated";

GRANT SELECT ON TABLE public."ReferralEvent" TO "authenticated";

GRANT TRIGGER ON TABLE public."ReferralEvent" TO "authenticated";

GRANT TRUNCATE ON TABLE public."ReferralEvent" TO "authenticated";

GRANT UPDATE ON TABLE public."ReferralEvent" TO "authenticated";

GRANT DELETE ON TABLE public."ReferralEvent" TO "service_role";

GRANT INSERT ON TABLE public."ReferralEvent" TO "service_role";

GRANT REFERENCES ON TABLE public."ReferralEvent" TO "service_role";

GRANT SELECT ON TABLE public."ReferralEvent" TO "service_role";

GRANT TRIGGER ON TABLE public."ReferralEvent" TO "service_role";

GRANT TRUNCATE ON TABLE public."ReferralEvent" TO "service_role";

GRANT UPDATE ON TABLE public."ReferralEvent" TO "service_role";

GRANT DELETE ON TABLE public."Stream" TO "anon";

GRANT INSERT ON TABLE public."Stream" TO "anon";

GRANT REFERENCES ON TABLE public."Stream" TO "anon";

GRANT SELECT ON TABLE public."Stream" TO "anon";

GRANT TRIGGER ON TABLE public."Stream" TO "anon";

GRANT TRUNCATE ON TABLE public."Stream" TO "anon";

GRANT UPDATE ON TABLE public."Stream" TO "anon";

GRANT DELETE ON TABLE public."Stream" TO "authenticated";

GRANT INSERT ON TABLE public."Stream" TO "authenticated";

GRANT REFERENCES ON TABLE public."Stream" TO "authenticated";

GRANT SELECT ON TABLE public."Stream" TO "authenticated";

GRANT TRIGGER ON TABLE public."Stream" TO "authenticated";

GRANT TRUNCATE ON TABLE public."Stream" TO "authenticated";

GRANT UPDATE ON TABLE public."Stream" TO "authenticated";

GRANT DELETE ON TABLE public."Stream" TO "service_role";

GRANT INSERT ON TABLE public."Stream" TO "service_role";

GRANT REFERENCES ON TABLE public."Stream" TO "service_role";

GRANT SELECT ON TABLE public."Stream" TO "service_role";

GRANT TRIGGER ON TABLE public."Stream" TO "service_role";

GRANT TRUNCATE ON TABLE public."Stream" TO "service_role";

GRANT UPDATE ON TABLE public."Stream" TO "service_role";

GRANT DELETE ON TABLE public."StudioProject" TO "anon";

GRANT INSERT ON TABLE public."StudioProject" TO "anon";

GRANT REFERENCES ON TABLE public."StudioProject" TO "anon";

GRANT SELECT ON TABLE public."StudioProject" TO "anon";

GRANT TRIGGER ON TABLE public."StudioProject" TO "anon";

GRANT TRUNCATE ON TABLE public."StudioProject" TO "anon";

GRANT UPDATE ON TABLE public."StudioProject" TO "anon";

GRANT DELETE ON TABLE public."StudioProject" TO "authenticated";

GRANT INSERT ON TABLE public."StudioProject" TO "authenticated";

GRANT REFERENCES ON TABLE public."StudioProject" TO "authenticated";

GRANT SELECT ON TABLE public."StudioProject" TO "authenticated";

GRANT TRIGGER ON TABLE public."StudioProject" TO "authenticated";

GRANT TRUNCATE ON TABLE public."StudioProject" TO "authenticated";

GRANT UPDATE ON TABLE public."StudioProject" TO "authenticated";

GRANT DELETE ON TABLE public."StudioProject" TO "service_role";

GRANT INSERT ON TABLE public."StudioProject" TO "service_role";

GRANT REFERENCES ON TABLE public."StudioProject" TO "service_role";

GRANT SELECT ON TABLE public."StudioProject" TO "service_role";

GRANT TRIGGER ON TABLE public."StudioProject" TO "service_role";

GRANT TRUNCATE ON TABLE public."StudioProject" TO "service_role";

GRANT UPDATE ON TABLE public."StudioProject" TO "service_role";

GRANT DELETE ON TABLE public."Subscription" TO "anon";

GRANT INSERT ON TABLE public."Subscription" TO "anon";

GRANT REFERENCES ON TABLE public."Subscription" TO "anon";

GRANT SELECT ON TABLE public."Subscription" TO "anon";

GRANT TRIGGER ON TABLE public."Subscription" TO "anon";

GRANT TRUNCATE ON TABLE public."Subscription" TO "anon";

GRANT UPDATE ON TABLE public."Subscription" TO "anon";

GRANT DELETE ON TABLE public."Subscription" TO "authenticated";

GRANT INSERT ON TABLE public."Subscription" TO "authenticated";

GRANT REFERENCES ON TABLE public."Subscription" TO "authenticated";

GRANT SELECT ON TABLE public."Subscription" TO "authenticated";

GRANT TRIGGER ON TABLE public."Subscription" TO "authenticated";

GRANT TRUNCATE ON TABLE public."Subscription" TO "authenticated";

GRANT UPDATE ON TABLE public."Subscription" TO "authenticated";

GRANT DELETE ON TABLE public."Subscription" TO "service_role";

GRANT INSERT ON TABLE public."Subscription" TO "service_role";

GRANT REFERENCES ON TABLE public."Subscription" TO "service_role";

GRANT SELECT ON TABLE public."Subscription" TO "service_role";

GRANT TRIGGER ON TABLE public."Subscription" TO "service_role";

GRANT TRUNCATE ON TABLE public."Subscription" TO "service_role";

GRANT UPDATE ON TABLE public."Subscription" TO "service_role";

GRANT DELETE ON TABLE public."Suggestion" TO "anon";

GRANT INSERT ON TABLE public."Suggestion" TO "anon";

GRANT REFERENCES ON TABLE public."Suggestion" TO "anon";

GRANT SELECT ON TABLE public."Suggestion" TO "anon";

GRANT TRIGGER ON TABLE public."Suggestion" TO "anon";

GRANT TRUNCATE ON TABLE public."Suggestion" TO "anon";

GRANT UPDATE ON TABLE public."Suggestion" TO "anon";

GRANT DELETE ON TABLE public."Suggestion" TO "authenticated";

GRANT INSERT ON TABLE public."Suggestion" TO "authenticated";

GRANT REFERENCES ON TABLE public."Suggestion" TO "authenticated";

GRANT SELECT ON TABLE public."Suggestion" TO "authenticated";

GRANT TRIGGER ON TABLE public."Suggestion" TO "authenticated";

GRANT TRUNCATE ON TABLE public."Suggestion" TO "authenticated";

GRANT UPDATE ON TABLE public."Suggestion" TO "authenticated";

GRANT DELETE ON TABLE public."Suggestion" TO "service_role";

GRANT INSERT ON TABLE public."Suggestion" TO "service_role";

GRANT REFERENCES ON TABLE public."Suggestion" TO "service_role";

GRANT SELECT ON TABLE public."Suggestion" TO "service_role";

GRANT TRIGGER ON TABLE public."Suggestion" TO "service_role";

GRANT TRUNCATE ON TABLE public."Suggestion" TO "service_role";

GRANT UPDATE ON TABLE public."Suggestion" TO "service_role";

GRANT DELETE ON TABLE public."UsageEvent" TO "anon";

GRANT INSERT ON TABLE public."UsageEvent" TO "anon";

GRANT REFERENCES ON TABLE public."UsageEvent" TO "anon";

GRANT SELECT ON TABLE public."UsageEvent" TO "anon";

GRANT TRIGGER ON TABLE public."UsageEvent" TO "anon";

GRANT TRUNCATE ON TABLE public."UsageEvent" TO "anon";

GRANT UPDATE ON TABLE public."UsageEvent" TO "anon";

GRANT DELETE ON TABLE public."UsageEvent" TO "authenticated";

GRANT INSERT ON TABLE public."UsageEvent" TO "authenticated";

GRANT REFERENCES ON TABLE public."UsageEvent" TO "authenticated";

GRANT SELECT ON TABLE public."UsageEvent" TO "authenticated";

GRANT TRIGGER ON TABLE public."UsageEvent" TO "authenticated";

GRANT TRUNCATE ON TABLE public."UsageEvent" TO "authenticated";

GRANT UPDATE ON TABLE public."UsageEvent" TO "authenticated";

GRANT DELETE ON TABLE public."UsageEvent" TO "service_role";

GRANT INSERT ON TABLE public."UsageEvent" TO "service_role";

GRANT REFERENCES ON TABLE public."UsageEvent" TO "service_role";

GRANT SELECT ON TABLE public."UsageEvent" TO "service_role";

GRANT TRIGGER ON TABLE public."UsageEvent" TO "service_role";

GRANT TRUNCATE ON TABLE public."UsageEvent" TO "service_role";

GRANT UPDATE ON TABLE public."UsageEvent" TO "service_role";

GRANT DELETE ON TABLE public."User" TO "anon";

GRANT INSERT ON TABLE public."User" TO "anon";

GRANT REFERENCES ON TABLE public."User" TO "anon";

GRANT SELECT ON TABLE public."User" TO "anon";

GRANT TRIGGER ON TABLE public."User" TO "anon";

GRANT TRUNCATE ON TABLE public."User" TO "anon";

GRANT UPDATE ON TABLE public."User" TO "anon";

GRANT DELETE ON TABLE public."User" TO "authenticated";

GRANT INSERT ON TABLE public."User" TO "authenticated";

GRANT REFERENCES ON TABLE public."User" TO "authenticated";

GRANT SELECT ON TABLE public."User" TO "authenticated";

GRANT TRIGGER ON TABLE public."User" TO "authenticated";

GRANT TRUNCATE ON TABLE public."User" TO "authenticated";

GRANT UPDATE ON TABLE public."User" TO "authenticated";

GRANT DELETE ON TABLE public."User" TO "service_role";

GRANT INSERT ON TABLE public."User" TO "service_role";

GRANT REFERENCES ON TABLE public."User" TO "service_role";

GRANT SELECT ON TABLE public."User" TO "service_role";

GRANT TRIGGER ON TABLE public."User" TO "service_role";

GRANT TRUNCATE ON TABLE public."User" TO "service_role";

GRANT UPDATE ON TABLE public."User" TO "service_role";

GRANT DELETE ON TABLE public."Vote" TO "anon";

GRANT INSERT ON TABLE public."Vote" TO "anon";

GRANT REFERENCES ON TABLE public."Vote" TO "anon";

GRANT SELECT ON TABLE public."Vote" TO "anon";

GRANT TRIGGER ON TABLE public."Vote" TO "anon";

GRANT TRUNCATE ON TABLE public."Vote" TO "anon";

GRANT UPDATE ON TABLE public."Vote" TO "anon";

GRANT DELETE ON TABLE public."Vote" TO "authenticated";

GRANT INSERT ON TABLE public."Vote" TO "authenticated";

GRANT REFERENCES ON TABLE public."Vote" TO "authenticated";

GRANT SELECT ON TABLE public."Vote" TO "authenticated";

GRANT TRIGGER ON TABLE public."Vote" TO "authenticated";

GRANT TRUNCATE ON TABLE public."Vote" TO "authenticated";

GRANT UPDATE ON TABLE public."Vote" TO "authenticated";

GRANT DELETE ON TABLE public."Vote" TO "service_role";

GRANT INSERT ON TABLE public."Vote" TO "service_role";

GRANT REFERENCES ON TABLE public."Vote" TO "service_role";

GRANT SELECT ON TABLE public."Vote" TO "service_role";

GRANT TRIGGER ON TABLE public."Vote" TO "service_role";

GRANT TRUNCATE ON TABLE public."Vote" TO "service_role";

GRANT UPDATE ON TABLE public."Vote" TO "service_role";

GRANT DELETE ON TABLE public."Vote_v2" TO "anon";

GRANT INSERT ON TABLE public."Vote_v2" TO "anon";

GRANT REFERENCES ON TABLE public."Vote_v2" TO "anon";

GRANT SELECT ON TABLE public."Vote_v2" TO "anon";

GRANT TRIGGER ON TABLE public."Vote_v2" TO "anon";

GRANT TRUNCATE ON TABLE public."Vote_v2" TO "anon";

GRANT UPDATE ON TABLE public."Vote_v2" TO "anon";

GRANT DELETE ON TABLE public."Vote_v2" TO "authenticated";

GRANT INSERT ON TABLE public."Vote_v2" TO "authenticated";

GRANT REFERENCES ON TABLE public."Vote_v2" TO "authenticated";

GRANT SELECT ON TABLE public."Vote_v2" TO "authenticated";

GRANT TRIGGER ON TABLE public."Vote_v2" TO "authenticated";

GRANT TRUNCATE ON TABLE public."Vote_v2" TO "authenticated";

GRANT UPDATE ON TABLE public."Vote_v2" TO "authenticated";

GRANT DELETE ON TABLE public."Vote_v2" TO "service_role";

GRANT INSERT ON TABLE public."Vote_v2" TO "service_role";

GRANT REFERENCES ON TABLE public."Vote_v2" TO "service_role";

GRANT SELECT ON TABLE public."Vote_v2" TO "service_role";

GRANT TRIGGER ON TABLE public."Vote_v2" TO "service_role";

GRANT TRUNCATE ON TABLE public."Vote_v2" TO "service_role";

GRANT UPDATE ON TABLE public."Vote_v2" TO "service_role";

GRANT DELETE ON TABLE public."WebhookEvent" TO "anon";

GRANT INSERT ON TABLE public."WebhookEvent" TO "anon";

GRANT REFERENCES ON TABLE public."WebhookEvent" TO "anon";

GRANT SELECT ON TABLE public."WebhookEvent" TO "anon";

GRANT TRIGGER ON TABLE public."WebhookEvent" TO "anon";

GRANT TRUNCATE ON TABLE public."WebhookEvent" TO "anon";

GRANT UPDATE ON TABLE public."WebhookEvent" TO "anon";

GRANT DELETE ON TABLE public."WebhookEvent" TO "authenticated";

GRANT INSERT ON TABLE public."WebhookEvent" TO "authenticated";

GRANT REFERENCES ON TABLE public."WebhookEvent" TO "authenticated";

GRANT SELECT ON TABLE public."WebhookEvent" TO "authenticated";

GRANT TRIGGER ON TABLE public."WebhookEvent" TO "authenticated";

GRANT TRUNCATE ON TABLE public."WebhookEvent" TO "authenticated";

GRANT UPDATE ON TABLE public."WebhookEvent" TO "authenticated";

GRANT DELETE ON TABLE public."WebhookEvent" TO "service_role";

GRANT INSERT ON TABLE public."WebhookEvent" TO "service_role";

GRANT REFERENCES ON TABLE public."WebhookEvent" TO "service_role";

GRANT SELECT ON TABLE public."WebhookEvent" TO "service_role";

GRANT TRIGGER ON TABLE public."WebhookEvent" TO "service_role";

GRANT TRUNCATE ON TABLE public."WebhookEvent" TO "service_role";

GRANT UPDATE ON TABLE public."WebhookEvent" TO "service_role";

GRANT DELETE ON TABLE public."agents" TO "anon";

GRANT INSERT ON TABLE public."agents" TO "anon";

GRANT REFERENCES ON TABLE public."agents" TO "anon";

GRANT SELECT ON TABLE public."agents" TO "anon";

GRANT TRIGGER ON TABLE public."agents" TO "anon";

GRANT TRUNCATE ON TABLE public."agents" TO "anon";

GRANT UPDATE ON TABLE public."agents" TO "anon";

GRANT DELETE ON TABLE public."agents" TO "authenticated";

GRANT INSERT ON TABLE public."agents" TO "authenticated";

GRANT REFERENCES ON TABLE public."agents" TO "authenticated";

GRANT SELECT ON TABLE public."agents" TO "authenticated";

GRANT TRIGGER ON TABLE public."agents" TO "authenticated";

GRANT TRUNCATE ON TABLE public."agents" TO "authenticated";

GRANT UPDATE ON TABLE public."agents" TO "authenticated";

GRANT DELETE ON TABLE public."agents" TO "service_role";

GRANT INSERT ON TABLE public."agents" TO "service_role";

GRANT REFERENCES ON TABLE public."agents" TO "service_role";

GRANT SELECT ON TABLE public."agents" TO "service_role";

GRANT TRIGGER ON TABLE public."agents" TO "service_role";

GRANT TRUNCATE ON TABLE public."agents" TO "service_role";

GRANT UPDATE ON TABLE public."agents" TO "service_role";

GRANT DELETE ON TABLE public."ai_jobs" TO "anon";

GRANT INSERT ON TABLE public."ai_jobs" TO "anon";

GRANT REFERENCES ON TABLE public."ai_jobs" TO "anon";

GRANT SELECT ON TABLE public."ai_jobs" TO "anon";

GRANT TRIGGER ON TABLE public."ai_jobs" TO "anon";

GRANT TRUNCATE ON TABLE public."ai_jobs" TO "anon";

GRANT UPDATE ON TABLE public."ai_jobs" TO "anon";

GRANT DELETE ON TABLE public."ai_jobs" TO "authenticated";

GRANT INSERT ON TABLE public."ai_jobs" TO "authenticated";

GRANT REFERENCES ON TABLE public."ai_jobs" TO "authenticated";

GRANT SELECT ON TABLE public."ai_jobs" TO "authenticated";

GRANT TRIGGER ON TABLE public."ai_jobs" TO "authenticated";

GRANT TRUNCATE ON TABLE public."ai_jobs" TO "authenticated";

GRANT UPDATE ON TABLE public."ai_jobs" TO "authenticated";

GRANT DELETE ON TABLE public."ai_jobs" TO "service_role";

GRANT INSERT ON TABLE public."ai_jobs" TO "service_role";

GRANT REFERENCES ON TABLE public."ai_jobs" TO "service_role";

GRANT SELECT ON TABLE public."ai_jobs" TO "service_role";

GRANT TRIGGER ON TABLE public."ai_jobs" TO "service_role";

GRANT TRUNCATE ON TABLE public."ai_jobs" TO "service_role";

GRANT UPDATE ON TABLE public."ai_jobs" TO "service_role";

GRANT DELETE ON TABLE public."apps" TO "anon";

GRANT INSERT ON TABLE public."apps" TO "anon";

GRANT REFERENCES ON TABLE public."apps" TO "anon";

GRANT SELECT ON TABLE public."apps" TO "anon";

GRANT TRIGGER ON TABLE public."apps" TO "anon";

GRANT TRUNCATE ON TABLE public."apps" TO "anon";

GRANT UPDATE ON TABLE public."apps" TO "anon";

GRANT DELETE ON TABLE public."apps" TO "authenticated";

GRANT INSERT ON TABLE public."apps" TO "authenticated";

GRANT REFERENCES ON TABLE public."apps" TO "authenticated";

GRANT SELECT ON TABLE public."apps" TO "authenticated";

GRANT TRIGGER ON TABLE public."apps" TO "authenticated";

GRANT TRUNCATE ON TABLE public."apps" TO "authenticated";

GRANT UPDATE ON TABLE public."apps" TO "authenticated";

GRANT DELETE ON TABLE public."apps" TO "service_role";

GRANT INSERT ON TABLE public."apps" TO "service_role";

GRANT REFERENCES ON TABLE public."apps" TO "service_role";

GRANT SELECT ON TABLE public."apps" TO "service_role";

GRANT TRIGGER ON TABLE public."apps" TO "service_role";

GRANT TRUNCATE ON TABLE public."apps" TO "service_role";

GRANT UPDATE ON TABLE public."apps" TO "service_role";

GRANT DELETE ON TABLE public."integration_provider" TO "anon";

GRANT INSERT ON TABLE public."integration_provider" TO "anon";

GRANT REFERENCES ON TABLE public."integration_provider" TO "anon";

GRANT SELECT ON TABLE public."integration_provider" TO "anon";

GRANT TRIGGER ON TABLE public."integration_provider" TO "anon";

GRANT TRUNCATE ON TABLE public."integration_provider" TO "anon";

GRANT UPDATE ON TABLE public."integration_provider" TO "anon";

GRANT DELETE ON TABLE public."integration_provider" TO "authenticated";

GRANT INSERT ON TABLE public."integration_provider" TO "authenticated";

GRANT REFERENCES ON TABLE public."integration_provider" TO "authenticated";

GRANT SELECT ON TABLE public."integration_provider" TO "authenticated";

GRANT TRIGGER ON TABLE public."integration_provider" TO "authenticated";

GRANT TRUNCATE ON TABLE public."integration_provider" TO "authenticated";

GRANT UPDATE ON TABLE public."integration_provider" TO "authenticated";

GRANT DELETE ON TABLE public."integration_provider" TO "service_role";

GRANT INSERT ON TABLE public."integration_provider" TO "service_role";

GRANT REFERENCES ON TABLE public."integration_provider" TO "service_role";

GRANT SELECT ON TABLE public."integration_provider" TO "service_role";

GRANT TRIGGER ON TABLE public."integration_provider" TO "service_role";

GRANT TRUNCATE ON TABLE public."integration_provider" TO "service_role";

GRANT UPDATE ON TABLE public."integration_provider" TO "service_role";

GRANT DELETE ON TABLE public."integrations" TO "anon";

GRANT INSERT ON TABLE public."integrations" TO "anon";

GRANT REFERENCES ON TABLE public."integrations" TO "anon";

GRANT SELECT ON TABLE public."integrations" TO "anon";

GRANT TRIGGER ON TABLE public."integrations" TO "anon";

GRANT TRUNCATE ON TABLE public."integrations" TO "anon";

GRANT UPDATE ON TABLE public."integrations" TO "anon";

GRANT DELETE ON TABLE public."integrations" TO "authenticated";

GRANT INSERT ON TABLE public."integrations" TO "authenticated";

GRANT REFERENCES ON TABLE public."integrations" TO "authenticated";

GRANT SELECT ON TABLE public."integrations" TO "authenticated";

GRANT TRIGGER ON TABLE public."integrations" TO "authenticated";

GRANT TRUNCATE ON TABLE public."integrations" TO "authenticated";

GRANT UPDATE ON TABLE public."integrations" TO "authenticated";

GRANT DELETE ON TABLE public."integrations" TO "service_role";

GRANT INSERT ON TABLE public."integrations" TO "service_role";

GRANT REFERENCES ON TABLE public."integrations" TO "service_role";

GRANT SELECT ON TABLE public."integrations" TO "service_role";

GRANT TRIGGER ON TABLE public."integrations" TO "service_role";

GRANT TRUNCATE ON TABLE public."integrations" TO "service_role";

GRANT UPDATE ON TABLE public."integrations" TO "service_role";

GRANT DELETE ON TABLE public."media" TO "anon";

GRANT INSERT ON TABLE public."media" TO "anon";

GRANT REFERENCES ON TABLE public."media" TO "anon";

GRANT SELECT ON TABLE public."media" TO "anon";

GRANT TRIGGER ON TABLE public."media" TO "anon";

GRANT TRUNCATE ON TABLE public."media" TO "anon";

GRANT UPDATE ON TABLE public."media" TO "anon";

GRANT DELETE ON TABLE public."media" TO "authenticated";

GRANT INSERT ON TABLE public."media" TO "authenticated";

GRANT REFERENCES ON TABLE public."media" TO "authenticated";

GRANT SELECT ON TABLE public."media" TO "authenticated";

GRANT TRIGGER ON TABLE public."media" TO "authenticated";

GRANT TRUNCATE ON TABLE public."media" TO "authenticated";

GRANT UPDATE ON TABLE public."media" TO "authenticated";

GRANT DELETE ON TABLE public."media" TO "service_role";

GRANT INSERT ON TABLE public."media" TO "service_role";

GRANT REFERENCES ON TABLE public."media" TO "service_role";

GRANT SELECT ON TABLE public."media" TO "service_role";

GRANT TRIGGER ON TABLE public."media" TO "service_role";

GRANT TRUNCATE ON TABLE public."media" TO "service_role";

GRANT UPDATE ON TABLE public."media" TO "service_role";

GRANT DELETE ON TABLE public."memberships" TO "anon";

GRANT INSERT ON TABLE public."memberships" TO "anon";

GRANT REFERENCES ON TABLE public."memberships" TO "anon";

GRANT SELECT ON TABLE public."memberships" TO "anon";

GRANT TRIGGER ON TABLE public."memberships" TO "anon";

GRANT TRUNCATE ON TABLE public."memberships" TO "anon";

GRANT UPDATE ON TABLE public."memberships" TO "anon";

GRANT DELETE ON TABLE public."memberships" TO "authenticated";

GRANT INSERT ON TABLE public."memberships" TO "authenticated";

GRANT REFERENCES ON TABLE public."memberships" TO "authenticated";

GRANT SELECT ON TABLE public."memberships" TO "authenticated";

GRANT TRIGGER ON TABLE public."memberships" TO "authenticated";

GRANT TRUNCATE ON TABLE public."memberships" TO "authenticated";

GRANT UPDATE ON TABLE public."memberships" TO "authenticated";

GRANT DELETE ON TABLE public."memberships" TO "service_role";

GRANT INSERT ON TABLE public."memberships" TO "service_role";

GRANT REFERENCES ON TABLE public."memberships" TO "service_role";

GRANT SELECT ON TABLE public."memberships" TO "service_role";

GRANT TRIGGER ON TABLE public."memberships" TO "service_role";

GRANT TRUNCATE ON TABLE public."memberships" TO "service_role";

GRANT UPDATE ON TABLE public."memberships" TO "service_role";

GRANT DELETE ON TABLE public."messages" TO "anon";

GRANT INSERT ON TABLE public."messages" TO "anon";

GRANT REFERENCES ON TABLE public."messages" TO "anon";

GRANT SELECT ON TABLE public."messages" TO "anon";

GRANT TRIGGER ON TABLE public."messages" TO "anon";

GRANT TRUNCATE ON TABLE public."messages" TO "anon";

GRANT UPDATE ON TABLE public."messages" TO "anon";

GRANT DELETE ON TABLE public."messages" TO "authenticated";

GRANT INSERT ON TABLE public."messages" TO "authenticated";

GRANT REFERENCES ON TABLE public."messages" TO "authenticated";

GRANT SELECT ON TABLE public."messages" TO "authenticated";

GRANT TRIGGER ON TABLE public."messages" TO "authenticated";

GRANT TRUNCATE ON TABLE public."messages" TO "authenticated";

GRANT UPDATE ON TABLE public."messages" TO "authenticated";

GRANT DELETE ON TABLE public."messages" TO "service_role";

GRANT INSERT ON TABLE public."messages" TO "service_role";

GRANT REFERENCES ON TABLE public."messages" TO "service_role";

GRANT SELECT ON TABLE public."messages" TO "service_role";

GRANT TRIGGER ON TABLE public."messages" TO "service_role";

GRANT TRUNCATE ON TABLE public."messages" TO "service_role";

GRANT UPDATE ON TABLE public."messages" TO "service_role";

GRANT DELETE ON TABLE public."organizations" TO "anon";

GRANT INSERT ON TABLE public."organizations" TO "anon";

GRANT REFERENCES ON TABLE public."organizations" TO "anon";

GRANT SELECT ON TABLE public."organizations" TO "anon";

GRANT TRIGGER ON TABLE public."organizations" TO "anon";

GRANT TRUNCATE ON TABLE public."organizations" TO "anon";

GRANT UPDATE ON TABLE public."organizations" TO "anon";

GRANT DELETE ON TABLE public."organizations" TO "authenticated";

GRANT INSERT ON TABLE public."organizations" TO "authenticated";

GRANT REFERENCES ON TABLE public."organizations" TO "authenticated";

GRANT SELECT ON TABLE public."organizations" TO "authenticated";

GRANT TRIGGER ON TABLE public."organizations" TO "authenticated";

GRANT TRUNCATE ON TABLE public."organizations" TO "authenticated";

GRANT UPDATE ON TABLE public."organizations" TO "authenticated";

GRANT DELETE ON TABLE public."organizations" TO "service_role";

GRANT INSERT ON TABLE public."organizations" TO "service_role";

GRANT REFERENCES ON TABLE public."organizations" TO "service_role";

GRANT SELECT ON TABLE public."organizations" TO "service_role";

GRANT TRIGGER ON TABLE public."organizations" TO "service_role";

GRANT TRUNCATE ON TABLE public."organizations" TO "service_role";

GRANT UPDATE ON TABLE public."organizations" TO "service_role";

GRANT DELETE ON TABLE public."products" TO "anon";

GRANT INSERT ON TABLE public."products" TO "anon";

GRANT REFERENCES ON TABLE public."products" TO "anon";

GRANT SELECT ON TABLE public."products" TO "anon";

GRANT TRIGGER ON TABLE public."products" TO "anon";

GRANT TRUNCATE ON TABLE public."products" TO "anon";

GRANT UPDATE ON TABLE public."products" TO "anon";

GRANT DELETE ON TABLE public."products" TO "authenticated";

GRANT INSERT ON TABLE public."products" TO "authenticated";

GRANT REFERENCES ON TABLE public."products" TO "authenticated";

GRANT SELECT ON TABLE public."products" TO "authenticated";

GRANT TRIGGER ON TABLE public."products" TO "authenticated";

GRANT TRUNCATE ON TABLE public."products" TO "authenticated";

GRANT UPDATE ON TABLE public."products" TO "authenticated";

GRANT DELETE ON TABLE public."products" TO "service_role";

GRANT INSERT ON TABLE public."products" TO "service_role";

GRANT REFERENCES ON TABLE public."products" TO "service_role";

GRANT SELECT ON TABLE public."products" TO "service_role";

GRANT TRIGGER ON TABLE public."products" TO "service_role";

GRANT TRUNCATE ON TABLE public."products" TO "service_role";

GRANT UPDATE ON TABLE public."products" TO "service_role";

GRANT DELETE ON TABLE public."roles" TO "anon";

GRANT INSERT ON TABLE public."roles" TO "anon";

GRANT REFERENCES ON TABLE public."roles" TO "anon";

GRANT SELECT ON TABLE public."roles" TO "anon";

GRANT TRIGGER ON TABLE public."roles" TO "anon";

GRANT TRUNCATE ON TABLE public."roles" TO "anon";

GRANT UPDATE ON TABLE public."roles" TO "anon";

GRANT DELETE ON TABLE public."roles" TO "authenticated";

GRANT INSERT ON TABLE public."roles" TO "authenticated";

GRANT REFERENCES ON TABLE public."roles" TO "authenticated";

GRANT SELECT ON TABLE public."roles" TO "authenticated";

GRANT TRIGGER ON TABLE public."roles" TO "authenticated";

GRANT TRUNCATE ON TABLE public."roles" TO "authenticated";

GRANT UPDATE ON TABLE public."roles" TO "authenticated";

GRANT DELETE ON TABLE public."roles" TO "service_role";

GRANT INSERT ON TABLE public."roles" TO "service_role";

GRANT REFERENCES ON TABLE public."roles" TO "service_role";

GRANT SELECT ON TABLE public."roles" TO "service_role";

GRANT TRIGGER ON TABLE public."roles" TO "service_role";

GRANT TRUNCATE ON TABLE public."roles" TO "service_role";

GRANT UPDATE ON TABLE public."roles" TO "service_role";

GRANT DELETE ON TABLE public."storage_buckets" TO "anon";

GRANT INSERT ON TABLE public."storage_buckets" TO "anon";

GRANT REFERENCES ON TABLE public."storage_buckets" TO "anon";

GRANT SELECT ON TABLE public."storage_buckets" TO "anon";

GRANT TRIGGER ON TABLE public."storage_buckets" TO "anon";

GRANT TRUNCATE ON TABLE public."storage_buckets" TO "anon";

GRANT UPDATE ON TABLE public."storage_buckets" TO "anon";

GRANT DELETE ON TABLE public."storage_buckets" TO "authenticated";

GRANT INSERT ON TABLE public."storage_buckets" TO "authenticated";

GRANT REFERENCES ON TABLE public."storage_buckets" TO "authenticated";

GRANT SELECT ON TABLE public."storage_buckets" TO "authenticated";

GRANT TRIGGER ON TABLE public."storage_buckets" TO "authenticated";

GRANT TRUNCATE ON TABLE public."storage_buckets" TO "authenticated";

GRANT UPDATE ON TABLE public."storage_buckets" TO "authenticated";

GRANT DELETE ON TABLE public."storage_buckets" TO "service_role";

GRANT INSERT ON TABLE public."storage_buckets" TO "service_role";

GRANT REFERENCES ON TABLE public."storage_buckets" TO "service_role";

GRANT SELECT ON TABLE public."storage_buckets" TO "service_role";

GRANT TRIGGER ON TABLE public."storage_buckets" TO "service_role";

GRANT TRUNCATE ON TABLE public."storage_buckets" TO "service_role";

GRANT UPDATE ON TABLE public."storage_buckets" TO "service_role";

GRANT DELETE ON TABLE public."transactions" TO "anon";

GRANT INSERT ON TABLE public."transactions" TO "anon";

GRANT REFERENCES ON TABLE public."transactions" TO "anon";

GRANT SELECT ON TABLE public."transactions" TO "anon";

GRANT TRIGGER ON TABLE public."transactions" TO "anon";

GRANT TRUNCATE ON TABLE public."transactions" TO "anon";

GRANT UPDATE ON TABLE public."transactions" TO "anon";

GRANT DELETE ON TABLE public."transactions" TO "authenticated";

GRANT INSERT ON TABLE public."transactions" TO "authenticated";

GRANT REFERENCES ON TABLE public."transactions" TO "authenticated";

GRANT SELECT ON TABLE public."transactions" TO "authenticated";

GRANT TRIGGER ON TABLE public."transactions" TO "authenticated";

GRANT TRUNCATE ON TABLE public."transactions" TO "authenticated";

GRANT UPDATE ON TABLE public."transactions" TO "authenticated";

GRANT DELETE ON TABLE public."transactions" TO "service_role";

GRANT INSERT ON TABLE public."transactions" TO "service_role";

GRANT REFERENCES ON TABLE public."transactions" TO "service_role";

GRANT SELECT ON TABLE public."transactions" TO "service_role";

GRANT TRIGGER ON TABLE public."transactions" TO "service_role";

GRANT TRUNCATE ON TABLE public."transactions" TO "service_role";

GRANT UPDATE ON TABLE public."transactions" TO "service_role";

GRANT DELETE ON TABLE public."wallets" TO "anon";

GRANT INSERT ON TABLE public."wallets" TO "anon";

GRANT REFERENCES ON TABLE public."wallets" TO "anon";

GRANT SELECT ON TABLE public."wallets" TO "anon";

GRANT TRIGGER ON TABLE public."wallets" TO "anon";

GRANT TRUNCATE ON TABLE public."wallets" TO "anon";

GRANT UPDATE ON TABLE public."wallets" TO "anon";

GRANT DELETE ON TABLE public."wallets" TO "authenticated";

GRANT INSERT ON TABLE public."wallets" TO "authenticated";

GRANT REFERENCES ON TABLE public."wallets" TO "authenticated";

GRANT SELECT ON TABLE public."wallets" TO "authenticated";

GRANT TRIGGER ON TABLE public."wallets" TO "authenticated";

GRANT TRUNCATE ON TABLE public."wallets" TO "authenticated";

GRANT UPDATE ON TABLE public."wallets" TO "authenticated";

GRANT DELETE ON TABLE public."wallets" TO "service_role";

GRANT INSERT ON TABLE public."wallets" TO "service_role";

GRANT REFERENCES ON TABLE public."wallets" TO "service_role";

GRANT SELECT ON TABLE public."wallets" TO "service_role";

GRANT TRIGGER ON TABLE public."wallets" TO "service_role";

GRANT TRUNCATE ON TABLE public."wallets" TO "service_role";

GRANT UPDATE ON TABLE public."wallets" TO "service_role";

GRANT DELETE ON TABLE public."zooka_activity_logs" TO "anon";

GRANT INSERT ON TABLE public."zooka_activity_logs" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_activity_logs" TO "anon";

GRANT SELECT ON TABLE public."zooka_activity_logs" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_activity_logs" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_activity_logs" TO "anon";

GRANT UPDATE ON TABLE public."zooka_activity_logs" TO "anon";

GRANT DELETE ON TABLE public."zooka_activity_logs" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_activity_logs" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_activity_logs" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_activity_logs" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_activity_logs" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_activity_logs" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_activity_logs" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_activity_logs" TO "service_role";

GRANT INSERT ON TABLE public."zooka_activity_logs" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_activity_logs" TO "service_role";

GRANT SELECT ON TABLE public."zooka_activity_logs" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_activity_logs" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_activity_logs" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_activity_logs" TO "service_role";

GRANT DELETE ON TABLE public."zooka_ai_content" TO "anon";

GRANT INSERT ON TABLE public."zooka_ai_content" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_ai_content" TO "anon";

GRANT SELECT ON TABLE public."zooka_ai_content" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_ai_content" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_ai_content" TO "anon";

GRANT UPDATE ON TABLE public."zooka_ai_content" TO "anon";

GRANT DELETE ON TABLE public."zooka_ai_content" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_ai_content" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_ai_content" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_ai_content" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_ai_content" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_ai_content" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_ai_content" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_ai_content" TO "service_role";

GRANT INSERT ON TABLE public."zooka_ai_content" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_ai_content" TO "service_role";

GRANT SELECT ON TABLE public."zooka_ai_content" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_ai_content" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_ai_content" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_ai_content" TO "service_role";

GRANT DELETE ON TABLE public."zooka_bookings" TO "anon";

GRANT INSERT ON TABLE public."zooka_bookings" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_bookings" TO "anon";

GRANT SELECT ON TABLE public."zooka_bookings" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_bookings" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_bookings" TO "anon";

GRANT UPDATE ON TABLE public."zooka_bookings" TO "anon";

GRANT DELETE ON TABLE public."zooka_bookings" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_bookings" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_bookings" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_bookings" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_bookings" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_bookings" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_bookings" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_bookings" TO "service_role";

GRANT INSERT ON TABLE public."zooka_bookings" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_bookings" TO "service_role";

GRANT SELECT ON TABLE public."zooka_bookings" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_bookings" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_bookings" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_bookings" TO "service_role";

GRANT DELETE ON TABLE public."zooka_businesses" TO "anon";

GRANT INSERT ON TABLE public."zooka_businesses" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_businesses" TO "anon";

GRANT SELECT ON TABLE public."zooka_businesses" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_businesses" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_businesses" TO "anon";

GRANT UPDATE ON TABLE public."zooka_businesses" TO "anon";

GRANT DELETE ON TABLE public."zooka_businesses" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_businesses" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_businesses" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_businesses" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_businesses" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_businesses" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_businesses" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_businesses" TO "service_role";

GRANT INSERT ON TABLE public."zooka_businesses" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_businesses" TO "service_role";

GRANT SELECT ON TABLE public."zooka_businesses" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_businesses" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_businesses" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_businesses" TO "service_role";

GRANT DELETE ON TABLE public."zooka_contacts" TO "anon";

GRANT INSERT ON TABLE public."zooka_contacts" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_contacts" TO "anon";

GRANT SELECT ON TABLE public."zooka_contacts" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_contacts" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_contacts" TO "anon";

GRANT UPDATE ON TABLE public."zooka_contacts" TO "anon";

GRANT DELETE ON TABLE public."zooka_contacts" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_contacts" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_contacts" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_contacts" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_contacts" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_contacts" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_contacts" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_contacts" TO "service_role";

GRANT INSERT ON TABLE public."zooka_contacts" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_contacts" TO "service_role";

GRANT SELECT ON TABLE public."zooka_contacts" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_contacts" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_contacts" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_contacts" TO "service_role";

GRANT DELETE ON TABLE public."zooka_conversations" TO "anon";

GRANT INSERT ON TABLE public."zooka_conversations" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_conversations" TO "anon";

GRANT SELECT ON TABLE public."zooka_conversations" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_conversations" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_conversations" TO "anon";

GRANT UPDATE ON TABLE public."zooka_conversations" TO "anon";

GRANT DELETE ON TABLE public."zooka_conversations" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_conversations" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_conversations" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_conversations" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_conversations" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_conversations" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_conversations" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_conversations" TO "service_role";

GRANT INSERT ON TABLE public."zooka_conversations" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_conversations" TO "service_role";

GRANT SELECT ON TABLE public."zooka_conversations" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_conversations" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_conversations" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_conversations" TO "service_role";

GRANT DELETE ON TABLE public."zooka_gifts" TO "anon";

GRANT INSERT ON TABLE public."zooka_gifts" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_gifts" TO "anon";

GRANT SELECT ON TABLE public."zooka_gifts" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_gifts" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_gifts" TO "anon";

GRANT UPDATE ON TABLE public."zooka_gifts" TO "anon";

GRANT DELETE ON TABLE public."zooka_gifts" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_gifts" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_gifts" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_gifts" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_gifts" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_gifts" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_gifts" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_gifts" TO "service_role";

GRANT INSERT ON TABLE public."zooka_gifts" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_gifts" TO "service_role";

GRANT SELECT ON TABLE public."zooka_gifts" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_gifts" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_gifts" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_gifts" TO "service_role";

GRANT DELETE ON TABLE public."zooka_landmarks" TO "anon";

GRANT INSERT ON TABLE public."zooka_landmarks" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_landmarks" TO "anon";

GRANT SELECT ON TABLE public."zooka_landmarks" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_landmarks" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_landmarks" TO "anon";

GRANT UPDATE ON TABLE public."zooka_landmarks" TO "anon";

GRANT DELETE ON TABLE public."zooka_landmarks" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_landmarks" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_landmarks" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_landmarks" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_landmarks" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_landmarks" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_landmarks" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_landmarks" TO "service_role";

GRANT INSERT ON TABLE public."zooka_landmarks" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_landmarks" TO "service_role";

GRANT SELECT ON TABLE public."zooka_landmarks" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_landmarks" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_landmarks" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_landmarks" TO "service_role";

GRANT DELETE ON TABLE public."zooka_marketplace_products" TO "anon";

GRANT INSERT ON TABLE public."zooka_marketplace_products" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_marketplace_products" TO "anon";

GRANT SELECT ON TABLE public."zooka_marketplace_products" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_marketplace_products" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_marketplace_products" TO "anon";

GRANT UPDATE ON TABLE public."zooka_marketplace_products" TO "anon";

GRANT DELETE ON TABLE public."zooka_marketplace_products" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_marketplace_products" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_marketplace_products" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_marketplace_products" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_marketplace_products" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_marketplace_products" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_marketplace_products" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_marketplace_products" TO "service_role";

GRANT INSERT ON TABLE public."zooka_marketplace_products" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_marketplace_products" TO "service_role";

GRANT SELECT ON TABLE public."zooka_marketplace_products" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_marketplace_products" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_marketplace_products" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_marketplace_products" TO "service_role";

GRANT DELETE ON TABLE public."zooka_media_files" TO "anon";

GRANT INSERT ON TABLE public."zooka_media_files" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_media_files" TO "anon";

GRANT SELECT ON TABLE public."zooka_media_files" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_media_files" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_media_files" TO "anon";

GRANT UPDATE ON TABLE public."zooka_media_files" TO "anon";

GRANT DELETE ON TABLE public."zooka_media_files" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_media_files" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_media_files" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_media_files" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_media_files" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_media_files" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_media_files" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_media_files" TO "service_role";

GRANT INSERT ON TABLE public."zooka_media_files" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_media_files" TO "service_role";

GRANT SELECT ON TABLE public."zooka_media_files" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_media_files" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_media_files" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_media_files" TO "service_role";

GRANT DELETE ON TABLE public."zooka_messages" TO "anon";

GRANT INSERT ON TABLE public."zooka_messages" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_messages" TO "anon";

GRANT SELECT ON TABLE public."zooka_messages" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_messages" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_messages" TO "anon";

GRANT UPDATE ON TABLE public."zooka_messages" TO "anon";

GRANT DELETE ON TABLE public."zooka_messages" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_messages" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_messages" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_messages" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_messages" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_messages" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_messages" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_messages" TO "service_role";

GRANT INSERT ON TABLE public."zooka_messages" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_messages" TO "service_role";

GRANT SELECT ON TABLE public."zooka_messages" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_messages" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_messages" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_messages" TO "service_role";

GRANT DELETE ON TABLE public."zooka_notifications" TO "anon";

GRANT INSERT ON TABLE public."zooka_notifications" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_notifications" TO "anon";

GRANT SELECT ON TABLE public."zooka_notifications" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_notifications" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_notifications" TO "anon";

GRANT UPDATE ON TABLE public."zooka_notifications" TO "anon";

GRANT DELETE ON TABLE public."zooka_notifications" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_notifications" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_notifications" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_notifications" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_notifications" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_notifications" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_notifications" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_notifications" TO "service_role";

GRANT INSERT ON TABLE public."zooka_notifications" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_notifications" TO "service_role";

GRANT SELECT ON TABLE public."zooka_notifications" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_notifications" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_notifications" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_notifications" TO "service_role";

GRANT DELETE ON TABLE public."zooka_orders" TO "anon";

GRANT INSERT ON TABLE public."zooka_orders" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_orders" TO "anon";

GRANT SELECT ON TABLE public."zooka_orders" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_orders" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_orders" TO "anon";

GRANT UPDATE ON TABLE public."zooka_orders" TO "anon";

GRANT DELETE ON TABLE public."zooka_orders" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_orders" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_orders" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_orders" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_orders" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_orders" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_orders" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_orders" TO "service_role";

GRANT INSERT ON TABLE public."zooka_orders" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_orders" TO "service_role";

GRANT SELECT ON TABLE public."zooka_orders" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_orders" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_orders" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_orders" TO "service_role";

GRANT DELETE ON TABLE public."zooka_payments" TO "anon";

GRANT INSERT ON TABLE public."zooka_payments" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_payments" TO "anon";

GRANT SELECT ON TABLE public."zooka_payments" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_payments" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_payments" TO "anon";

GRANT UPDATE ON TABLE public."zooka_payments" TO "anon";

GRANT DELETE ON TABLE public."zooka_payments" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_payments" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_payments" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_payments" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_payments" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_payments" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_payments" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_payments" TO "service_role";

GRANT INSERT ON TABLE public."zooka_payments" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_payments" TO "service_role";

GRANT SELECT ON TABLE public."zooka_payments" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_payments" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_payments" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_payments" TO "service_role";

GRANT DELETE ON TABLE public."zooka_projects" TO "anon";

GRANT INSERT ON TABLE public."zooka_projects" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_projects" TO "anon";

GRANT SELECT ON TABLE public."zooka_projects" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_projects" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_projects" TO "anon";

GRANT UPDATE ON TABLE public."zooka_projects" TO "anon";

GRANT DELETE ON TABLE public."zooka_projects" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_projects" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_projects" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_projects" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_projects" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_projects" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_projects" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_projects" TO "service_role";

GRANT INSERT ON TABLE public."zooka_projects" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_projects" TO "service_role";

GRANT SELECT ON TABLE public."zooka_projects" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_projects" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_projects" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_projects" TO "service_role";

GRANT DELETE ON TABLE public."zooka_reviews" TO "anon";

GRANT INSERT ON TABLE public."zooka_reviews" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_reviews" TO "anon";

GRANT SELECT ON TABLE public."zooka_reviews" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_reviews" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_reviews" TO "anon";

GRANT UPDATE ON TABLE public."zooka_reviews" TO "anon";

GRANT DELETE ON TABLE public."zooka_reviews" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_reviews" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_reviews" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_reviews" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_reviews" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_reviews" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_reviews" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_reviews" TO "service_role";

GRANT INSERT ON TABLE public."zooka_reviews" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_reviews" TO "service_role";

GRANT SELECT ON TABLE public."zooka_reviews" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_reviews" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_reviews" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_reviews" TO "service_role";

GRANT DELETE ON TABLE public."zooka_settings" TO "anon";

GRANT INSERT ON TABLE public."zooka_settings" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_settings" TO "anon";

GRANT SELECT ON TABLE public."zooka_settings" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_settings" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_settings" TO "anon";

GRANT UPDATE ON TABLE public."zooka_settings" TO "anon";

GRANT DELETE ON TABLE public."zooka_settings" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_settings" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_settings" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_settings" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_settings" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_settings" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_settings" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_settings" TO "service_role";

GRANT INSERT ON TABLE public."zooka_settings" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_settings" TO "service_role";

GRANT SELECT ON TABLE public."zooka_settings" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_settings" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_settings" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_settings" TO "service_role";

GRANT DELETE ON TABLE public."zooka_social_accounts" TO "anon";

GRANT INSERT ON TABLE public."zooka_social_accounts" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_social_accounts" TO "anon";

GRANT SELECT ON TABLE public."zooka_social_accounts" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_social_accounts" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_social_accounts" TO "anon";

GRANT UPDATE ON TABLE public."zooka_social_accounts" TO "anon";

GRANT DELETE ON TABLE public."zooka_social_accounts" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_social_accounts" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_social_accounts" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_social_accounts" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_social_accounts" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_social_accounts" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_social_accounts" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_social_accounts" TO "service_role";

GRANT INSERT ON TABLE public."zooka_social_accounts" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_social_accounts" TO "service_role";

GRANT SELECT ON TABLE public."zooka_social_accounts" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_social_accounts" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_social_accounts" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_social_accounts" TO "service_role";

GRANT DELETE ON TABLE public."zooka_subscriptions" TO "anon";

GRANT INSERT ON TABLE public."zooka_subscriptions" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_subscriptions" TO "anon";

GRANT SELECT ON TABLE public."zooka_subscriptions" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_subscriptions" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_subscriptions" TO "anon";

GRANT UPDATE ON TABLE public."zooka_subscriptions" TO "anon";

GRANT DELETE ON TABLE public."zooka_subscriptions" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_subscriptions" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_subscriptions" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_subscriptions" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_subscriptions" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_subscriptions" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_subscriptions" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_subscriptions" TO "service_role";

GRANT INSERT ON TABLE public."zooka_subscriptions" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_subscriptions" TO "service_role";

GRANT SELECT ON TABLE public."zooka_subscriptions" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_subscriptions" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_subscriptions" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_subscriptions" TO "service_role";

GRANT DELETE ON TABLE public."zooka_tasks" TO "anon";

GRANT INSERT ON TABLE public."zooka_tasks" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_tasks" TO "anon";

GRANT SELECT ON TABLE public."zooka_tasks" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_tasks" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_tasks" TO "anon";

GRANT UPDATE ON TABLE public."zooka_tasks" TO "anon";

GRANT DELETE ON TABLE public."zooka_tasks" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_tasks" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_tasks" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_tasks" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_tasks" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_tasks" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_tasks" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_tasks" TO "service_role";

GRANT INSERT ON TABLE public."zooka_tasks" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_tasks" TO "service_role";

GRANT SELECT ON TABLE public."zooka_tasks" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_tasks" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_tasks" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_tasks" TO "service_role";

GRANT DELETE ON TABLE public."zooka_tickets" TO "anon";

GRANT INSERT ON TABLE public."zooka_tickets" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_tickets" TO "anon";

GRANT SELECT ON TABLE public."zooka_tickets" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_tickets" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_tickets" TO "anon";

GRANT UPDATE ON TABLE public."zooka_tickets" TO "anon";

GRANT DELETE ON TABLE public."zooka_tickets" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_tickets" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_tickets" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_tickets" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_tickets" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_tickets" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_tickets" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_tickets" TO "service_role";

GRANT INSERT ON TABLE public."zooka_tickets" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_tickets" TO "service_role";

GRANT SELECT ON TABLE public."zooka_tickets" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_tickets" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_tickets" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_tickets" TO "service_role";

GRANT DELETE ON TABLE public."zooka_transactions" TO "anon";

GRANT INSERT ON TABLE public."zooka_transactions" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_transactions" TO "anon";

GRANT SELECT ON TABLE public."zooka_transactions" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_transactions" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_transactions" TO "anon";

GRANT UPDATE ON TABLE public."zooka_transactions" TO "anon";

GRANT DELETE ON TABLE public."zooka_transactions" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_transactions" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_transactions" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_transactions" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_transactions" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_transactions" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_transactions" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_transactions" TO "service_role";

GRANT INSERT ON TABLE public."zooka_transactions" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_transactions" TO "service_role";

GRANT SELECT ON TABLE public."zooka_transactions" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_transactions" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_transactions" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_transactions" TO "service_role";

GRANT DELETE ON TABLE public."zooka_user_profiles_extended" TO "anon";

GRANT INSERT ON TABLE public."zooka_user_profiles_extended" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_user_profiles_extended" TO "anon";

GRANT SELECT ON TABLE public."zooka_user_profiles_extended" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_user_profiles_extended" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_user_profiles_extended" TO "anon";

GRANT UPDATE ON TABLE public."zooka_user_profiles_extended" TO "anon";

GRANT DELETE ON TABLE public."zooka_user_profiles_extended" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_user_profiles_extended" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_user_profiles_extended" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_user_profiles_extended" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_user_profiles_extended" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_user_profiles_extended" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_user_profiles_extended" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_user_profiles_extended" TO "service_role";

GRANT INSERT ON TABLE public."zooka_user_profiles_extended" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_user_profiles_extended" TO "service_role";

GRANT SELECT ON TABLE public."zooka_user_profiles_extended" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_user_profiles_extended" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_user_profiles_extended" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_user_profiles_extended" TO "service_role";

GRANT DELETE ON TABLE public."zooka_users" TO "anon";

GRANT INSERT ON TABLE public."zooka_users" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_users" TO "anon";

GRANT SELECT ON TABLE public."zooka_users" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_users" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_users" TO "anon";

GRANT UPDATE ON TABLE public."zooka_users" TO "anon";

GRANT DELETE ON TABLE public."zooka_users" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_users" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_users" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_users" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_users" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_users" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_users" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_users" TO "service_role";

GRANT INSERT ON TABLE public."zooka_users" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_users" TO "service_role";

GRANT SELECT ON TABLE public."zooka_users" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_users" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_users" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_users" TO "service_role";

GRANT DELETE ON TABLE public."zooka_wallets" TO "anon";

GRANT INSERT ON TABLE public."zooka_wallets" TO "anon";

GRANT REFERENCES ON TABLE public."zooka_wallets" TO "anon";

GRANT SELECT ON TABLE public."zooka_wallets" TO "anon";

GRANT TRIGGER ON TABLE public."zooka_wallets" TO "anon";

GRANT TRUNCATE ON TABLE public."zooka_wallets" TO "anon";

GRANT UPDATE ON TABLE public."zooka_wallets" TO "anon";

GRANT DELETE ON TABLE public."zooka_wallets" TO "authenticated";

GRANT INSERT ON TABLE public."zooka_wallets" TO "authenticated";

GRANT REFERENCES ON TABLE public."zooka_wallets" TO "authenticated";

GRANT SELECT ON TABLE public."zooka_wallets" TO "authenticated";

GRANT TRIGGER ON TABLE public."zooka_wallets" TO "authenticated";

GRANT TRUNCATE ON TABLE public."zooka_wallets" TO "authenticated";

GRANT UPDATE ON TABLE public."zooka_wallets" TO "authenticated";

GRANT DELETE ON TABLE public."zooka_wallets" TO "service_role";

GRANT INSERT ON TABLE public."zooka_wallets" TO "service_role";

GRANT REFERENCES ON TABLE public."zooka_wallets" TO "service_role";

GRANT SELECT ON TABLE public."zooka_wallets" TO "service_role";

GRANT TRIGGER ON TABLE public."zooka_wallets" TO "service_role";

GRANT TRUNCATE ON TABLE public."zooka_wallets" TO "service_role";

GRANT UPDATE ON TABLE public."zooka_wallets" TO "service_role";
