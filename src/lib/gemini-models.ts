// filepath: src/lib/gemini-models.ts

/**
 * Gemini 4 世代系モデル（`gemini-helium` / `gemini-4-*`）判定。
 * これらのモデルは `temperature` 等のサンプリングパラメータ省略、`thinkingBudget` 非対応（HTTP 400）、
 * および `thinkingLevel`（`MINIMAL` / `LOW` / `MEDIUM` / `HIGH` / `XHIGH`）指定を前提とする。
 */
export function isGemini4GenerationModel(modelName: string): boolean {
  return (
    modelName === "gemini-helium" ||
    modelName.startsWith("gemini-helium-") ||
    modelName.startsWith("gemini-4")
  );
}
