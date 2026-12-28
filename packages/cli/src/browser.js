import { chromium } from "playwright";

export function buildChromiumArgs({ gpuBackend = "auto", sandbox = true } = {}) {
  const args = [
    "--ignore-gpu-blocklist",
    "--enable-webgl",
    "--enable-unsafe-swiftshader",
    "--disable-dev-shm-usage",
    "--autoplay-policy=no-user-gesture-required",
  ];
  if (!sandbox || process.platform === "linux") {
    args.push("--no-sandbox", "--disable-setuid-sandbox");
  }
  if (gpuBackend === "egl") {
    args.push("--use-gl=angle", "--use-angle=gl-egl");
  } else if (gpuBackend === "vulkan") {
    args.push("--use-gl=angle", "--use-angle=vulkan", "--enable-features=Vulkan");
  } else if (gpuBackend === "metal") {
    args.push("--use-gl=angle", "--use-angle=metal");
  } else if (gpuBackend === "gl") {
    args.push("--use-gl=angle", "--use-angle=gl");
  } else if (gpuBackend === "swiftshader") {
    args.push("--use-gl=angle", "--use-angle=swiftshader");
  } else if (process.platform === "darwin") {
    args.push("--use-gl=angle", "--use-angle=metal");
  } else if (process.platform === "linux") {
    args.push("--use-gl=angle", "--use-angle=gl-egl");
  }
  return args;
}

export function isSoftwareWebGLRenderer(rendererString) {
  if (!rendererString) return true;
  return /swiftshader|llvmpipe|softpipe|mesa\s+offscreen|basic\s+render\s+driver/i.test(rendererString);
}

export async function launchRenderBrowser({
  gpuBackend = "auto",
  executablePath = process.env.SIMPLERENDER_CHROME_PATH || undefined,
  headless = true,
  extraArgs = [],
} = {}) {
  const args = [...buildChromiumArgs({ gpuBackend }), ...extraArgs];
  const launchOpts = { headless, args };
  if (executablePath) {
    launchOpts.executablePath = executablePath;
  } else {
    launchOpts.channel = "chromium";
  }
  return chromium.launch(launchOpts);
}
