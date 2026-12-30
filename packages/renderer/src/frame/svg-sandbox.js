/**
 * All engines measure some SVG costumes in an iframe of their own. This frame has no origin, so it may not look into another
 * one: `contentDocument` is null and the costume is lost. Give them a hidden place in this document instead.
 * They removed scripts from what they put there; outside pictures are kept away by the policy, like in their iframe.
 */
const policy = document.createElement("meta");
policy.httpEquiv = "Content-Security-Policy";
policy.content = "img-src data: blob:; font-src 'self' data: blob:";
document.head.append(policy);

const places = new WeakMap();
const { get } = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentDocument");
Object.defineProperty(HTMLIFrameElement.prototype, "contentDocument", {
  configurable: true,
  get() {
    const own = get.call(this);
    if (own || this.className !== "scratch-svg-renderer-sandbox") return own;
    let place = places.get(this);
    if (!place) {
      const host = document.createElement("div");
      host.style.cssText = "position:absolute;top:-10000px;left:-10000px;width:0;height:0;visibility:hidden";
      const body = document.createElement("div");
      host.attachShadow({ mode: "open" }).append(body); // the styles of a costume stay in there
      this.after(host);
      place = { body, open() {}, write() {}, close() {} };
      places.set(this, place);
    }
    return place;
  },
});
