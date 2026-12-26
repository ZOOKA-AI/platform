"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ConfirmDestructiveAction } from "@/components/confirm-destructive-action";
import { MediaPreview } from "@/components/studio/media-preview";
import { AUDIO_ACCEPT, studioAudioType } from "@/lib/studio/audio-upload-type";
import { uploadStudioFile } from "@/lib/studio/upload-file";

/**
 * The creative studio, Arabic first.
 *
 * Uploaded assets use tenant-scoped storage. Local edits and MP4 renders require
 * the server media engine. AI generation requires a connected provider.
 */

interface Asset {
  id: string;
  kind: "image" | "video" | "audio";
  source: "upload" | "derived";
  mimeType: string;
  bytes: number;
  width: number | null;
  height: number | null;
  durationSeconds: string | null;
  status: string;
  label: string | null;
  parentAssetId: string | null;
  createdAt: string;
}

type Tab = "library" | "images" | "video" | "audio" | "ai";
type AudioEdit =
  | { op: "trim"; start: number; seconds: number }
  | { op: "gain"; gainDb: number }
  | { op: "mix"; gainDb: number; voiceoverAssetId: string };

function audioName(asset: Asset) {
  return asset.label ?? `صوت ${asset.id.slice(0, 8)}`;
}

function AudioPreview({ asset }: { asset: Asset }) {
  const [failed, setFailed] = useState(false);
  const url = `/api/studio/assets/${asset.id}/file`;
  return (
    <div className="flex flex-col gap-1 text-xs">
      <span>معاينة الصوت: {audioName(asset)}</span>
      <MediaPreview
        className="max-w-full"
        kind="audio"
        label={`معاينة ${audioName(asset)}`}
        onError={() => setFailed(true)}
        src={url}
      />
      {failed && (
        <span role="alert">
          تعذّرت معاينة الملف في المتصفح. يمكنك تنزيله لفتحه بمشغّل آخر.
        </span>
      )}
      <a className="underline" href={`${url}?download=1`}>
        تنزيل الصوت
      </a>
    </div>
  );
}

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "library", label: "مكتبة الوسائط" },
  { id: "images", label: "الصور" },
  { id: "video", label: "الفيديو" },
  { id: "audio", label: "الصوت" },
  { id: "ai", label: "توليد بالذكاء الاصطناعي" },
];

const SIZE_PRESETS = [
  { label: "ستوري 1080×1920", width: 1080, height: 1920 },
  { label: "مربع 1080×1080", width: 1080, height: 1080 },
  { label: "أفقي 1920×1080", width: 1920, height: 1080 },
];

function humanBytes(bytes: number) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function post<T>(
  url: string,
  body: unknown
): Promise<{ ok: boolean; data: T }> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as T;
  return { ok: response.ok, data };
}

export function StudioConsole({
  initialTab = "library",
}: {
  initialTab?: Tab;
}) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [usage, setUsage] = useState<{ assets: number; bytes: number }>({
    assets: 0,
    bytes: 0,
  });
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [logoId, setLogoId] = useState<string | null>(null);
  const [caption, setCaption] = useState("تقنية بإيمان، تقدم بأخلاق");
  const [aspect, setAspect] = useState<"9:16" | "1:1" | "16:9">("9:16");
  const [sceneIds, setSceneIds] = useState<string[] | null>(null);
  const [sceneSeconds, setSceneSeconds] = useState(2);
  const [narration, setNarration] = useState("");
  const [track, setTrack] = useState<Asset | null>(null);
  const [voiceoverId, setVoiceoverId] = useState<string | null>(null);
  const [trimStart, setTrimStart] = useState(0);
  const [trimSeconds, setTrimSeconds] = useState(10);
  const [gainDb, setGainDb] = useState(0);
  // Real readiness of the local ffmpeg engine (#340): edit, render and
  // narration all run through ffmpeg, so they are disabled when it is missing
  // instead of failing with "spawn ffmpeg ENOENT" after a click.
  const [localEngine, setLocalEngine] = useState<{
    ready: boolean;
    detail: string | null;
  } | null>(null);
  const [ttsReady, setTtsReady] = useState(false);
  const readiness = useRef<AbortController | null>(null);
  const checkReadiness = useCallback(() => {
    readiness.current?.abort();
    const controller = new AbortController();
    readiness.current = controller;
    const { signal } = controller;
    fetch("/api/studio/providers", { signal })
      .then((response) => (response.ok ? response.json() : null))
      .then(
        (
          data: {
            providers?: {
              provider: string;
              ready: boolean;
              detail?: string | null;
            }[];
          } | null
        ) => {
          if (signal.aborted) {
            return;
          }
          const row = data?.providers?.find(
            (p) => p.provider === "local-ffmpeg"
          );
          setLocalEngine(
            row
              ? { ready: row.ready === true, detail: row.detail ?? null }
              : { ready: false, detail: null }
          );
        }
      )
      .catch(() => {
        if (!signal.aborted) {
          setLocalEngine({ ready: false, detail: null });
        }
      });
    fetch("/api/studio/tts", { signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { tts?: { ready?: boolean } } | null) => {
        if (!signal.aborted) {
          setTtsReady(data?.tts?.ready === true);
        }
      })
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    checkReadiness();
    return () => readiness.current?.abort();
  }, [checkReadiness]);
  const localBlocked = localEngine?.ready !== true;
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/studio/assets");
      if (!response.ok) {
        throw new Error("asset_list_failed");
      }
      const data: {
        assets: Asset[];
        usage: { assets: number; bytes: number };
      } = await response.json();
      setAssets(data.assets);
      setUsage(data.usage);
    } catch {
      setNotice("تعذّر تحديث مكتبة الوسائط. أعد تحميل الصفحة للمحاولة من جديد.");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const images = useMemo(
    () =>
      assets.filter(
        (asset) => asset.kind === "image" && asset.status === "ready"
      ),
    [assets]
  );
  const videos = useMemo(
    () =>
      assets.filter(
        (asset) => asset.kind === "video" && asset.status === "ready"
      ),
    [assets]
  );
  const visuals = assets.filter(
    (asset) =>
      asset.status === "ready" &&
      (asset.kind === "image" || asset.kind === "video")
  );
  const selectedScenes =
    sceneIds === null
      ? (images.length ? images : visuals).slice(0, 6).map((asset) => asset.id)
      : sceneIds.filter((id) => visuals.some((asset) => asset.id === id));
  const audios = assets.filter((asset) => asset.kind === "audio");
  if (track && !audios.some((asset) => asset.id === track.id)) {
    audios.unshift(track);
  }
  const readyAudios = audios.filter((asset) => asset.status === "ready");
  const voiceover = readyAudios.find(
    (asset) => asset.id === voiceoverId && asset.id !== track?.id
  );
  const canTrim =
    track &&
    trimStart >= 0 &&
    trimStart <= 3600 &&
    (track.durationSeconds === null ||
      trimStart < Number(track.durationSeconds)) &&
    trimSeconds >= 0.5 &&
    trimSeconds <= 300;

  const selectNewAudio = (asset: Asset) => {
    setAssets((current) => [
      asset,
      ...current.filter((item) => item.id !== asset.id),
    ]);
    setTrack(asset);
    setVoiceoverId(null);
    setTab((current) => (current === "video" ? "video" : "audio"));
  };

  const upload = async (file: File) => {
    setBusy(true);
    setNotice(null);
    try {
      const response = await uploadStudioFile(file);
      const data = (await response.json().catch(() => ({}))) as {
        asset?: Asset;
        error?: string;
      };
      if (!response.ok || !data.asset) {
        if (studioAudioType(file.type, file.name)) {
          setTab("audio");
        }
        await load();
        if (data.error === "quota_exceeded") {
          setNotice("مساحة التخزين غير كافية لإضافة الملف.");
        } else if (data.error === "unreadable_media") {
          setNotice(
            "لم نجد مسارًا صوتيًا قابلًا للقراءة في الملف. جرّب نسخة MP3 أو WAV أو M4A أخرى."
          );
        } else if (response.status === 413) {
          setNotice("تعذّر الرفع: حجم الملف أكبر من الحد المسموح.");
        } else {
          setNotice(`تعذّر الرفع: ${data.error ?? response.status}`);
        }
        return;
      }
      const { asset } = data;
      if (asset.status !== "ready") {
        setNotice("حُفظ الملف، لكن لم ينجح فحصه ولا يمكن استخدامه في المعاينة.");
        if (asset.kind === "audio") {
          setTab("audio");
        }
      } else if (asset.kind === "audio") {
        selectNewAudio(asset);
        setNotice(
          `أُضيف الصوت: ${audioName(asset)}. يمكنك معاينته أو اختياره للفيديو.`
        );
      } else {
        setNotice(
          `رُفع الملف وقرأناه: ${asset.width ?? "?"}×${asset.height ?? "?"} · ${humanBytes(asset.bytes)}`
        );
      }
      await load();
    } catch {
      if (studioAudioType(file.type, file.name)) {
        setTab("audio");
      }
      await load();
      setNotice(
        "لم يصل تأكيد الرفع. تحقّق من الاتصال؛ إذا ظهر الملف في المكتبة، أعد فحصه قبل رفعه مرة أخرى."
      );
    } finally {
      setBusy(false);
    }
  };

  const edit = async (operation: Record<string, unknown>) => {
    if (!selectedImage) {
      setNotice("اختر صورة أولًا.");
      return;
    }
    setBusy(true);
    setNotice(null);
    const { ok, data } = await post<{
      asset?: Asset;
      error?: string;
      detail?: string;
    }>("/api/studio/edit", {
      kind: "image",
      assetId: selectedImage,
      operation,
    });
    setBusy(false);
    setNotice(
      ok
        ? `أُنجز التعديل: ${data.asset?.label ?? ""}`
        : `تعذّر التعديل: ${data.error ?? "سبب غير معروف"}${data.detail ? ` (${data.detail})` : ""}`
    );
    await load();
  };

  const removeBackground = async () => {
    if (!selectedImage) {
      return;
    }
    setBusy(true);
    setNotice(null);
    const { ok, data } = await post<{
      asset?: Asset;
      error?: string;
      detail?: string;
    }>("/api/studio/background", {
      assetId: selectedImage,
      model: "u2net",
    });
    setBusy(false);
    setNotice(
      ok
        ? `أُزيلت الخلفية: PNG بشفافية · ${humanBytes(data.asset?.bytes ?? 0)}`
        : `تعذّرت إزالة الخلفية: ${data.error ?? "سبب غير معروف"}${data.detail ? ` (${data.detail})` : ""}`
    );
    await load();
  };

  const createAudio = async (url: string, body: object, name: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const { ok, data } = await post<{ asset?: Asset; error?: string }>(
        url,
        body
      );
      if (
        !ok ||
        data.asset?.kind !== "audio" ||
        data.asset.status !== "ready"
      ) {
        setNotice(
          data.error === "asset_bytes_missing"
            ? "لم نجد الملف في التخزين. إذا كان الرفع جاريًا، انتظر وأعد الفحص. إذا انقطع، ارفع الملف من جديد."
            : `تعذّر تجهيز ${name}: ${data.error ?? "لم يصل ملف صوتي جاهز"}`
        );
        return;
      }
      selectNewAudio(data.asset);
      setNotice(`${name} جاهز للمعاينة.`);
      await load();
    } catch {
      setNotice(`لم يصل تأكيد إنشاء ${name}. تحقّق من الاتصال وحدّث المكتبة.`);
    } finally {
      setBusy(false);
    }
  };

  const narrate = () =>
    createAudio("/api/studio/tts", { text: narration }, "التعليق الصوتي");

  const editAudio = async (operation: AudioEdit) => {
    if (track) {
      await createAudio(
        "/api/studio/edit",
        { kind: "audio", assetId: track.id, ...operation },
        "الملف المعدّل"
      );
    }
  };

  const removeUnreadyAudio = async (asset: Asset) => {
    setBusy(true);
    try {
      const response = await fetch(`/api/studio/assets/${asset.id}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        setNotice(
          response.status === 409
            ? "مهلة الرفع لا تزال سارية. يمكنك حذف الحجز بعد انتهائها (حتى عشر دقائق)."
            : "تعذّر حذف الملف."
        );
        return;
      }
      setNotice("حُذف الملف من المكتبة.");
      await load();
    } catch {
      setNotice("لم يصل تأكيد الحذف. حدّث المكتبة قبل إعادة المحاولة.");
    } finally {
      setBusy(false);
    }
  };

  const render = async () => {
    if (selectedScenes.length === 0) {
      setNotice("اختر صورة أو مقطع فيديو واحدًا على الأقل.");
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const { ok, data } = await post<{
        asset?: Asset;
        error?: string;
        detail?: string;
      }>("/api/studio/render", {
        aspect,
        audioAssetId: track?.id ?? null,
        scenes: selectedScenes.map((assetId) => ({
          assetId,
          seconds: sceneSeconds,
        })),
      });
      if (!ok || data.asset?.status !== "ready") {
        setNotice(`تعذّر الإنتاج: ${data.error ?? "لم يصل ملف فيديو جاهز"}`);
        return;
      }
      setNotice(
        `أُنتج الفيديو: ${data.asset.width}×${data.asset.height} · ${Number(data.asset.durationSeconds).toFixed(1)} ثانية · ${humanBytes(data.asset.bytes)}`
      );
      await load();
      setTab("video");
    } catch {
      setNotice("لم يصل تأكيد إنتاج الفيديو. تحقّق من الاتصال وحدّث المكتبة.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="flex min-w-0 flex-col gap-4 rounded-2xl bg-[#0e192d] p-4 text-sm"
      dir="rtl"
      style={{ color: "#F8F9FA" }}
    >
      <header className="flex flex-col gap-1">
        <h1 className="text-lg font-semibold">الاستوديو الإبداعي</h1>
        <p className="text-xs opacity-70">
          ارفع صورك وصوتك وفيديوهاتك وعاينها. يحتاج تعديل الوسائط وإنتاج الفيديو
          إلى محرك التحرير.
        </p>
        <p className="text-xs opacity-60">
          الأصول: {usage.assets} · الحجم: {humanBytes(usage.bytes)}
        </p>
      </header>

      {localBlocked || !ttsReady ? (
        <div
          className="flex items-center gap-2 text-xs opacity-70"
          role="status"
        >
          <span>بعض المحركات غير متاحة أو لم يكتمل فحصها.</span>
          <button
            className="underline"
            onClick={() => {
              setLocalEngine(null);
              setTtsReady(false);
              checkReadiness();
            }}
            type="button"
          >
            إعادة فحص المحركات
          </button>
        </div>
      ) : null}

      <nav className="flex flex-wrap gap-2">
        {TABS.map((entry) => (
          <button
            className="rounded px-3 py-1.5 text-xs"
            key={entry.id}
            onClick={() => setTab(entry.id)}
            style={{
              background: tab === entry.id ? "#2E86AB" : "transparent",
              border: "1px solid rgba(255,255,255,0.2)",
            }}
            type="button"
          >
            {entry.label}
          </button>
        ))}
      </nav>

      <section className="flex flex-wrap items-center gap-2 rounded border border-white/10 p-3">
        <label className="flex flex-wrap items-center gap-2">
          {tab === "audio" ? "إضافة صوت" : "إضافة ملف"}
          <input
            accept={
              tab === "audio"
                ? AUDIO_ACCEPT
                : `image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime,${AUDIO_ACCEPT}`
            }
            className="text-xs"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) {
                upload(file);
              }
              event.target.value = "";
            }}
            type="file"
          />
        </label>
        <span className="text-xs opacity-60">
          {tab !== "audio" && "صور · فيديو MP4/MOV/WebM · "}صوت MP3/WAV/M4A حتى
          40 ميبيبايت
        </span>
      </section>

      {notice ? (
        <p
          className="rounded border border-white/10 px-3 py-2 text-xs"
          role="status"
          style={{ background: "rgba(162,59,114,0.15)" }}
        >
          {notice}
        </p>
      ) : null}

      {(tab === "library" || tab === "images") && (
        <section className="flex flex-col gap-2">
          <h2 className="text-xs font-semibold opacity-70">
            الصور ({images.length})
          </h2>
          <div className="flex flex-wrap gap-3">
            {images.map((asset) => (
              <button
                className="flex w-40 flex-col gap-1 rounded border p-1 text-right"
                key={asset.id}
                onClick={() => setSelectedImage(asset.id)}
                style={{
                  borderColor:
                    selectedImage === asset.id
                      ? "#2E86AB"
                      : "rgba(255,255,255,0.15)",
                  background:
                    selectedImage === asset.id
                      ? "rgba(46,134,171,0.15)"
                      : "transparent",
                }}
                type="button"
              >
                <Image
                  alt={asset.label ?? "صورة"}
                  className="h-24 w-full rounded object-cover"
                  height={asset.height || 96}
                  src={`/api/studio/assets/${asset.id}/file`}
                  unoptimized
                  width={asset.width || 160}
                />
                <span className="text-[11px] opacity-80">
                  {asset.width}×{asset.height} · {humanBytes(asset.bytes)}
                </span>
                <span className="text-[11px] opacity-50">
                  {asset.source === "upload"
                    ? "أصلية"
                    : `مشتقة: ${asset.label ?? ""}`}
                </span>
              </button>
            ))}
            {images.length === 0 ? (
              <p className="text-xs opacity-60">لا صور بعد.</p>
            ) : null}
          </div>
        </section>
      )}

      {tab === "images" && (
        <section className="flex flex-col gap-2 rounded border border-white/10 p-3">
          <h2 className="text-xs font-semibold opacity-70">
            تعديل الصورة المختارة
          </h2>
          {localEngine?.ready === false ? (
            <EngineMissingNotice detail={localEngine.detail} />
          ) : null}
          <div className="flex flex-wrap gap-2">
            {SIZE_PRESETS.map((preset) => (
              <button
                className="rounded border border-white/25 px-2 py-1 text-xs"
                disabled={busy || localBlocked}
                key={preset.label}
                onClick={() =>
                  edit({
                    op: "resize",
                    width: preset.width,
                    height: preset.height,
                  })
                }
                type="button"
              >
                {preset.label}
              </button>
            ))}
            <button
              className="rounded border border-white/25 px-2 py-1 text-xs"
              disabled={busy || localBlocked}
              onClick={() =>
                edit({ op: "crop", width: 800, height: 800, x: 0, y: 0 })
              }
              type="button"
            >
              قص 800×800
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              className="flex-1 rounded border border-white/20 bg-transparent px-2 py-1 text-xs"
              onChange={(event) => setCaption(event.target.value)}
              placeholder="نص للطباعة على الصورة"
              value={caption}
            />
            <button
              className="rounded px-2 py-1 text-xs"
              disabled={busy || localBlocked}
              onClick={() =>
                edit({
                  op: "text",
                  text: caption,
                  size: 64,
                  color: "white",
                  y: 40,
                })
              }
              style={{ background: "#A23B72" }}
              type="button"
            >
              طباعة النص
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="rounded border border-white/20 bg-transparent px-2 py-1 text-xs"
              onChange={(event) => setLogoId(event.target.value || null)}
              value={logoId ?? ""}
            >
              <option value="">اختر شعارًا من صورك</option>
              {images.map((asset) => (
                <option key={asset.id} value={asset.id}>
                  {asset.label ?? asset.id.slice(0, 8)}
                </option>
              ))}
            </select>
            <button
              className="rounded border border-white/25 px-2 py-1 text-xs"
              disabled={busy || !logoId || localBlocked}
              onClick={() =>
                logoId &&
                edit({
                  op: "logo",
                  logoAssetId: logoId,
                  scale: 0.2,
                  corner: "br",
                })
              }
              type="button"
            >
              إضافة الشعار
            </button>
            <button
              className="rounded border border-white/25 px-2 py-1 text-xs"
              disabled={busy || !selectedImage}
              onClick={removeBackground}
              type="button"
            >
              إزالة الخلفية (U2Net)
            </button>
          </div>
          {selectedImage ? (
            <a
              className="text-xs underline opacity-80"
              href={`/api/studio/assets/${selectedImage}/file?download=1`}
            >
              تنزيل الصورة المختارة
            </a>
          ) : null}
        </section>
      )}

      {tab === "video" && (
        <section className="flex flex-col gap-2 rounded border border-white/10 p-3">
          <h2 className="text-xs font-semibold opacity-70">
            إنتاج فيديو MP4 من الصور والمقاطع
          </h2>
          {localEngine?.ready === false ? (
            <EngineMissingNotice detail={localEngine.detail} />
          ) : null}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="flex items-center gap-1">
              المقاس
              <select
                className="rounded border border-white/20 bg-transparent px-2 py-1"
                onChange={(event) =>
                  setAspect(event.target.value as typeof aspect)
                }
                value={aspect}
              >
                <option value="9:16">9:16</option>
                <option value="1:1">1:1</option>
                <option value="16:9">16:9</option>
              </select>
            </label>
            <label className="flex items-center gap-1">
              مدة كل مشهد (ثانية)
              <input
                className="w-16 rounded border border-white/20 bg-transparent px-2 py-1"
                max={10}
                min={1}
                onChange={(event) =>
                  setSceneSeconds(Number(event.target.value) || 2)
                }
                type="number"
                value={sceneSeconds}
              />
            </label>
            <label className="flex items-center gap-1">
              الصوت
              <select
                className="rounded border border-white/20 bg-transparent px-2 py-1"
                onChange={(event) =>
                  setTrack(
                    readyAudios.find(
                      (asset) => asset.id === event.target.value
                    ) ?? null
                  )
                }
                value={track?.id ?? ""}
              >
                <option value="">بدون صوت</option>
                {readyAudios.map((asset) => (
                  <option key={asset.id} value={asset.id}>
                    {audioName(asset)} ·{" "}
                    {Number(asset.durationSeconds).toFixed(1)}s
                  </option>
                ))}
              </select>
            </label>
            <button
              className="rounded px-3 py-1.5 text-xs"
              disabled={
                busy ||
                localBlocked ||
                selectedScenes.length === 0 ||
                sceneSeconds < 1 ||
                sceneSeconds > 10
              }
              onClick={render}
              style={{ background: "#2E86AB" }}
              type="button"
            >
              أنتج الفيديو ({selectedScenes.length})
            </button>
          </div>
          <fieldset
            className="rounded border border-white/10 p-2 text-xs"
            disabled={busy}
          >
            <legend>ترتيب المشاهد</legend>
            {visuals.length ? (
              <>
                <p className="mb-2 opacity-80">
                  اختر حتى 12 مشهدًا بترتيب عرضها. يُستخدم مسار الصوت المختار فقط.
                </p>
                <div className="grid max-h-56 gap-1 overflow-y-auto sm:grid-cols-2">
                  {visuals.map((asset) => {
                    const index = selectedScenes.indexOf(asset.id);
                    const video = asset.kind === "video";
                    return (
                      <label
                        className="flex min-w-0 items-center gap-2 rounded border border-white/10 p-2"
                        key={asset.id}
                      >
                        <input
                          checked={index !== -1}
                          disabled={index === -1 && selectedScenes.length >= 12}
                          onChange={(event) =>
                            setSceneIds(
                              event.target.checked
                                ? [...selectedScenes, asset.id]
                                : selectedScenes.filter((id) => id !== asset.id)
                            )
                          }
                          type="checkbox"
                        />
                        {video ? (
                          <span className="grid h-10 w-14 shrink-0 place-items-center rounded bg-white/5 text-[11px]">
                            {asset.mimeType === "video/webm"
                              ? "WebM"
                              : asset.mimeType === "video/mp4"
                                ? "MP4"
                                : "MOV"}
                          </span>
                        ) : (
                          <Image
                            alt=""
                            className="h-10 w-14 rounded object-contain"
                            height={40}
                            src={`/api/studio/assets/${asset.id}/file`}
                            unoptimized
                            width={56}
                          />
                        )}
                        <span className="min-w-0 flex-1 truncate">
                          {asset.label || (video ? "مقطع فيديو" : "صورة")} ·{" "}
                          {humanBytes(asset.bytes)}
                        </span>
                        {index !== -1 && (
                          <strong className="text-cyan-300">{index + 1}</strong>
                        )}
                      </label>
                    );
                  })}
                </div>
                <button
                  className="mt-2 underline"
                  onClick={() => setSceneIds([])}
                  type="button"
                >
                  إلغاء التحديد
                </button>
              </>
            ) : (
              <p>ارفع صورة أو مقطع فيديو لاختيار المشاهد.</p>
            )}
          </fieldset>
          {track && <AudioPreview asset={track} key={track.id} />}
          <div className="flex flex-wrap items-center gap-2">
            <input
              className="flex-1 rounded border border-white/20 bg-transparent px-2 py-1 text-xs"
              onChange={(event) => setNarration(event.target.value)}
              placeholder="تعليق صوتي عربي (اختياري) — يُنطق على الخادم"
              value={narration}
            />
            <button
              className="rounded border border-white/25 px-2 py-1 text-xs"
              disabled={
                busy || narration.trim().length < 2 || localBlocked || !ttsReady
              }
              onClick={narrate}
              type="button"
            >
              توليد التعليق الصوتي
            </button>
          </div>
          {ttsReady ? null : (
            <p className="text-[11px] opacity-60">
              التعليق الصوتي غير متاح حتى ينجح فحص المحرك والصوت.
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            {videos.map((asset) => (
              <div
                className="flex w-56 flex-col gap-1 rounded border border-white/10 p-1"
                key={asset.id}
              >
                <MediaPreview
                  className="w-full rounded"
                  kind="video"
                  label={`معاينة ${asset.label ?? "الفيديو"}`}
                  src={`/api/studio/assets/${asset.id}/file`}
                />
                <span className="text-[11px] opacity-80">
                  {asset.width}×{asset.height} ·{" "}
                  {asset.durationSeconds &&
                    `${Number(asset.durationSeconds).toFixed(1)}s · `}
                  {humanBytes(asset.bytes)}
                </span>
                <a
                  className="text-[11px] underline"
                  href={`/api/studio/assets/${asset.id}/file?download=1`}
                >
                  تنزيل{" "}
                  {asset.mimeType === "video/mp4"
                    ? "MP4"
                    : asset.mimeType === "video/webm"
                      ? "WebM"
                      : "الفيديو"}
                </a>
              </div>
            ))}
            {videos.length === 0 ? (
              <p className="text-xs opacity-60">لا فيديو بعد.</p>
            ) : null}
          </div>
        </section>
      )}

      {tab === "audio" && (
        <section className="flex flex-col gap-2 rounded border border-white/10 p-3">
          <h2 className="text-xs font-semibold opacity-70">
            الصوت ({audios.length})
          </h2>
          {track && <AudioPreview asset={track} key={track.id} />}
          <div className="flex flex-col gap-2">
            {audios.map((asset) => (
              <div
                className="flex flex-wrap items-center gap-2 rounded border p-2"
                key={asset.id}
                style={{
                  borderColor:
                    track?.id === asset.id
                      ? "#2E86AB"
                      : "rgba(255,255,255,0.1)",
                }}
              >
                {asset.status === "ready" ? (
                  <button
                    aria-pressed={track?.id === asset.id}
                    className="rounded border border-white/25 px-2 py-0.5 text-[11px]"
                    onClick={() => setTrack(asset)}
                    type="button"
                  >
                    اختيار {audioName(asset)}
                  </button>
                ) : (
                  <>
                    <span>{audioName(asset)} — غير جاهز للمعاينة</span>
                    {asset.source === "upload" && (
                      <>
                        <button
                          className="underline"
                          disabled={busy}
                          onClick={() =>
                            createAudio(
                              `/api/studio/assets/${asset.id}`,
                              {},
                              "الملف الصوتي"
                            )
                          }
                          type="button"
                        >
                          إعادة فحص الصوت
                        </button>
                        <ConfirmDestructiveAction
                          confirmLabel="حذف"
                          description="سيُحذف الملف أو حجز الرفع من مساحة العمل."
                          disabled={busy}
                          lang="ar"
                          onConfirm={() => {
                            removeUnreadyAudio(asset);
                          }}
                          title="حذف الملف غير الجاهز؟"
                        >
                          <button
                            className="underline"
                            disabled={busy}
                            type="button"
                          >
                            حذف
                          </button>
                        </ConfirmDestructiveAction>
                      </>
                    )}
                  </>
                )}
                <span className="text-[11px] opacity-70">
                  {asset.durationSeconds !== null &&
                    `${Number(asset.durationSeconds).toFixed(1)}s · `}
                  {humanBytes(asset.bytes)}
                </span>
              </div>
            ))}
            {track ? (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="flex items-center gap-1">
                  البداية (ث)
                  <input
                    className="w-16 rounded border border-white/20 bg-transparent px-2 py-1"
                    max={3600}
                    min={0}
                    onChange={(event) =>
                      setTrimStart(Number(event.target.value))
                    }
                    step="any"
                    type="number"
                    value={trimStart}
                  />
                </label>
                <label className="flex items-center gap-1">
                  المدة (ث)
                  <input
                    className="w-16 rounded border border-white/20 bg-transparent px-2 py-1"
                    max={300}
                    min={0.5}
                    onChange={(event) =>
                      setTrimSeconds(Number(event.target.value))
                    }
                    step="any"
                    type="number"
                    value={trimSeconds}
                  />
                </label>
                <label className="flex items-center gap-1">
                  مستوى (dB)
                  <input
                    className="w-16 rounded border border-white/20 bg-transparent px-2 py-1"
                    max={20}
                    min={-30}
                    onChange={(event) =>
                      setGainDb(Number(event.target.value) || 0)
                    }
                    type="number"
                    value={gainDb}
                  />
                </label>
                <button
                  className="rounded border border-white/25 px-2 py-1"
                  disabled={busy || localBlocked || !canTrim}
                  onClick={() =>
                    editAudio({
                      op: "trim",
                      start: trimStart,
                      seconds: trimSeconds,
                    })
                  }
                  type="button"
                >
                  قص وتطبيع
                </button>
                <button
                  className="rounded border border-white/25 px-2 py-1"
                  disabled={busy || localBlocked || gainDb < -30 || gainDb > 20}
                  onClick={() => editAudio({ op: "gain", gainDb })}
                  type="button"
                >
                  تغيير المستوى
                </button>
                <select
                  aria-label="التعليق الصوتي للدمج"
                  className="rounded border border-white/20 bg-transparent px-2 py-1"
                  onChange={(event) =>
                    setVoiceoverId(event.target.value || null)
                  }
                  value={voiceover?.id ?? ""}
                >
                  <option value="">تعليق للدمج…</option>
                  {readyAudios
                    .filter((asset) => asset.id !== track.id)
                    .map((asset) => (
                      <option key={asset.id} value={asset.id}>
                        {audioName(asset)} ·{" "}
                        {Number(asset.durationSeconds).toFixed(1)}s
                      </option>
                    ))}
                </select>
                <button
                  className="rounded border border-white/25 px-2 py-1"
                  disabled={
                    busy ||
                    localBlocked ||
                    !voiceover ||
                    gainDb < -30 ||
                    gainDb > 12
                  }
                  onClick={() =>
                    voiceover &&
                    editAudio({
                      op: "mix",
                      voiceoverAssetId: voiceover.id,
                      gainDb,
                    })
                  }
                  type="button"
                >
                  دمج التعليق فوق الموسيقى
                </button>
              </div>
            ) : null}
            {audios.length === 0 ? (
              <p className="text-xs opacity-60">
                ارفع ملف MP3 أو WAV أو M4A لمعاينته واستخدامه في الفيديو.
              </p>
            ) : null}
          </div>
        </section>
      )}

      {tab === "ai" && <AiImagePanel onCreated={load} />}
    </div>
  );
}

interface ProviderRow {
  provider: string;
  kind: string;
  ready: boolean;
  capabilities: string[];
  detail: string | null;
  blocked?: string;
}

const PROVIDER_LABELS: Record<string, string> = {
  "cloudflare-workers-ai":
    "Cloudflare Workers AI (FLUX.1 schnell) — مجاني يوميًا",
  "ovhcloud-sdxl": "OVHcloud (Stable Diffusion XL) — مجاني",
  comfyui: "ComfyUI على خادمك",
  "runcomfy-cloud": "RunComfy — مدفوع بموافقة",
  "fal-cloud": "fal — مدفوع بموافقة",
  "local-ffmpeg": "المحرر المحلي (تعديل فقط)",
};

const GENERATE_ERRORS: Record<string, string> = {
  daily_image_limit:
    "وصلت مساحة العمل إلى حد الصور اليومي. يتجدد منتصف الليل بتوقيت UTC.",
  brand_palette_unavailable:
    "لا توجد ألوان HEX صالحة محفوظة لهوية مساحة العمل. حدّث هوية العلامة أو ألغِ الخيار.",
  brand_prompt_too_long: "اختصر وصف الصورة لإتاحة مساحة لألوان الهوية.",
  no_provider_ready: "لا يوجد مزوّد توليد مُفعّل الآن.",
  no_engine_for_generation: "لا يوجد مزوّد توليد مُفعّل الآن.",
  free_allowance_exhausted:
    "نفدت حصة المزوّد المجانية لليوم. حاول بعد منتصف الليل بتوقيت UTC.",
  credential_rejected: "مفتاح المزوّد مرفوض. يحتاج مالك المنصة إلى تحديثه.",
  timeout: "استغرق المزوّد وقتًا أطول من المسموح. حاول مرة أخرى.",
};

/**
 * Prompt-to-image, shown only with the providers' real state: a ready free tier gets a button, and
 * anything else shows the exact blocker instead of a button that would fail.
 */
function EngineMissingNotice({ detail }: { detail: string | null }) {
  return (
    <p
      className="rounded border border-amber-500/40 px-2 py-1 text-xs text-amber-300"
      role="status"
    >
      محرك التحرير المحلي غير متاح على هذا الخادم (engine_missing)
      {detail ? ` — ${detail}` : ""}. التعديل والفيديو والتعليق الصوتي معطّلة حتى
      يُثبَّت.
    </p>
  );
}

function AiImagePanel({ onCreated }: { onCreated: () => Promise<void> }) {
  const [providers, setProviders] = useState<ProviderRow[] | null>(null);
  const [prompt, setPrompt] = useState("");
  const [useBrandPalette, setUseBrandPalette] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    src: string;
    width: number;
    height: number;
  } | null>(null);

  useEffect(() => {
    (async () => {
      const response = await fetch("/api/studio/providers");
      const data = (await response.json().catch(() => ({}))) as {
        providers?: ProviderRow[];
      };
      setProviders(response.ok ? (data.providers ?? []) : []);
    })();
  }, []);

  const generators = (providers ?? []).filter(
    (row) =>
      row.capabilities.includes("image") && row.provider !== "local-ffmpeg"
  );
  const anyFreeReady = generators.some(
    (row) =>
      row.ready && (row.kind === "free_api" || row.kind === "self_hosted")
  );

  const generate = async () => {
    setBusy(true);
    setNotice(null);
    setPreview(null);
    const { ok, data } = await post<{
      preview?: string | null;
      asset?: Pick<Asset, "width" | "height">;
      provider?: string;
      seconds?: number;
      error?: string;
      brandPaletteApplied?: boolean;
    }>("/api/studio/generate", {
      prompt,
      capability: "image",
      useBrandPalette,
    });
    setBusy(false);
    if (!ok) {
      setNotice(
        `تعذّر التوليد: ${GENERATE_ERRORS[data.error ?? ""] ?? data.error ?? "سبب غير معروف"}`
      );
      return;
    }
    setPreview(
      data.preview
        ? {
            src: data.preview,
            width: data.asset?.width || 384,
            height: data.asset?.height || 384,
          }
        : null
    );
    setNotice(
      `وُلّدت الصورة عبر ${PROVIDER_LABELS[data.provider ?? ""] ?? data.provider} في ${data.seconds ?? "?"} ث، وحُفظت في المكتبة.${data.brandPaletteApplied ? " تم تمرير ألوان الهوية في الوصف." : ""}`
    );
    await onCreated();
  };

  return (
    <section
      className="flex flex-col gap-3 rounded border border-white/10 p-3 text-xs"
      data-testid="studio-ai-panel"
    >
      <h2 className="text-xs font-semibold opacity-70">
        توليد الصور بالذكاء الاصطناعي
      </h2>
      {providers === null ? (
        <p className="opacity-60">جارٍ فحص المزوّدين…</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {generators.map((row) => (
            <li className="flex items-center gap-2" key={row.provider}>
              <span className={row.ready ? "text-emerald-400" : "opacity-50"}>
                {row.ready ? "●" : "○"}
              </span>
              <span>{PROVIDER_LABELS[row.provider] ?? row.provider}</span>
              <span className="opacity-50">
                {row.ready ? "جاهز" : `غير مُفعّل (${row.blocked ?? "?"})`}
              </span>
            </li>
          ))}
        </ul>
      )}
      {anyFreeReady ? (
        <>
          <textarea
            className="min-h-20 rounded border border-white/10 bg-transparent p-2"
            dir="auto"
            maxLength={2000}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder="صف الصورة: الموضوع، الأسلوب، الألوان. الوصف بالإنجليزية يعطي نتيجة أدق."
            value={prompt}
          />
          <label className="flex min-h-10 items-center gap-2">
            <input
              checked={useBrandPalette}
              disabled={busy}
              onChange={(event) => setUseBrandPalette(event.target.checked)}
              type="checkbox"
            />
            <span>
              استخدم ألوان هوية مساحة العمل المحفوظة في وصف الصورة (HEX فقط، دون
              إرسال بقية بيانات الهوية)
            </span>
          </label>
          <button
            className="self-start rounded bg-white/10 px-3 py-1 disabled:opacity-40"
            disabled={busy || prompt.trim().length < 4}
            onClick={() => {
              generate();
            }}
            type="button"
          >
            {busy ? "جارٍ التوليد…" : "ولّد صورة"}
          </button>
        </>
      ) : providers === null ? null : (
        <p className="opacity-80">
          لا يوجد مزوّد توليد مجاني مُفعّل بعد. يحتاج مالك المنصة إلى إضافة مفتاح
          Cloudflare Workers AI أو OVHcloud.
        </p>
      )}
      {notice ? <p className="opacity-80">{notice}</p> : null}
      {preview ? (
        <Image
          alt="الصورة المولّدة"
          className="h-auto w-full max-w-sm rounded border border-white/10"
          height={preview.height}
          src={preview.src}
          unoptimized
          width={preview.width}
        />
      ) : null}
    </section>
  );
}
