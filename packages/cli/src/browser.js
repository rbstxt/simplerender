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
    args.push("--use-gl=angle", "--use-angle=vulkan");
  } else if (gpuBackend === "metal") {
    args.push("--use-gl=angle", "--use-angle=metal");
  } else if (gpuBackend === "gl") {
    args.push("--use-gl=angle", "--use-angle=gl");
  } else if (gpuBackend === "swiftshader") {
    args.push("--use-gl=angle", "--use-angle=swiftshader");
  } else if (process.platform === "darwin") {
    args.push("--use-gl=angle", "--use-angle=metal");
  } else if (process.platform === "linux") {
    args.push("--use-gl=angle", "--use-angle=vulkan");
  }
  // Motion blur and the way frames leave the page need WebGPU, which Chromium on Linux only has when asked for.
  if (process.platform === "linux") args.push("--enable-unsafe-webgpu", "--enable-features=Vulkan", "--disable-vulkan-surface");
  return args;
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
