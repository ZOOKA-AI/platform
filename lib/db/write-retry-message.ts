export const WRITE_RETRY_CODE = "database_temporarily_read_only";

export const WRITE_RETRY_MESSAGE = {
  ar: "تعذّر حفظ التغييرات مؤقتًا. حاول مرة أخرى بعد قليل.",
  en: "Your changes couldn't be saved temporarily. Please try again shortly.",
} as const;
