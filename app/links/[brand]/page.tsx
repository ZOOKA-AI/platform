import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { BrandLinkProfile } from "@/components/marketing/brand-link-profile";
import { getLang } from "@/lib/i18n";
import {
  getBrandLinkProfile,
  profileCanonicalUrl,
  SECONDARY_PROFILE_SLUGS,
} from "@/lib/marketing/brand-link-profiles";

export function generateStaticParams() {
  return SECONDARY_PROFILE_SLUGS.map((brand) => ({ brand }));
}

function secondaryProfile(brand: string) {
  const profile = getBrandLinkProfile(brand);
  if (!profile || profile.slug === "zooka") {
    notFound();
  }
  return profile;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ brand: string }>;
}): Promise<Metadata> {
  const profile = secondaryProfile((await params).brand);
  const title = `${profile.title.ar} | ${profile.title.en} — روابط`;
  const description = `${profile.bio.ar} ${profile.bio.en}`;
  const canonical = profileCanonicalUrl(profile.slug);
  return {
    title,
    description,
    alternates: { canonical },
    openGraph: { type: "website", title, description, url: canonical },
  };
}

export default function ProfilePage({
  params,
}: {
  params: Promise<{ brand: string }>;
}) {
  return (
    <Suspense fallback={<div className="min-h-dvh" />}>
      <ProfileContent params={params} />
    </Suspense>
  );
}

async function ProfileContent({
  params,
}: {
  params: Promise<{ brand: string }>;
}) {
  const profile = secondaryProfile((await params).brand);
  return <BrandLinkProfile lang={await getLang()} profile={profile} />;
}
