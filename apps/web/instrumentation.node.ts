import {
  initEventLogger,
  initTracing,
  loadAllPlugins,
} from "@karakeep/shared-server";

await loadAllPlugins();
await initTracing("web");
await initEventLogger("web");

import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";

if (
  serverConfig.inference.openAIBaseUrl &&
  serverConfig.inference.textModel === "gpt-6-luna"
) {
  logger.warn(
    "INFERENCE_TEXT_MODEL is not set while OPENAI_BASE_URL is custom; falling back to the default gpt-6-luna model will likely fail. Set INFERENCE_TEXT_MODEL to a model supported by your provider or disable inference.",
  );
}
