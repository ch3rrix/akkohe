import "./style.css";
import { startApp } from "./app.js";
import { keepData, watchPage } from "./lifecycle";
import { Service, type Connector } from "./service";
import { SimulatedDevice } from "./simulator";
import { BrowserStore, MemoryStore } from "./storage";
import { askForKeyboard, isSupported, openKeyboard } from "./transport";

function demoService(): Service {
  const device = new SimulatedDevice();
  return new Service(async () => ({ device, hasEvents: false, delays: { write: 0, read: 0 } }), new MemoryStore(), true);
}

function realService(): Service {
  const connector: Connector = async (callbacks) => {
    const device = await openKeyboard(callbacks);
    return device && { device, hasEvents: device.hasEvents };
  };
  const service = new Service(connector, new BrowserStore());
  navigator.hid.addEventListener("connect", () => service.retry());
  keepData(service, navigator.storage);
  return service;
}

/** Without WebHID there is no service, and the page explains which browser is needed. */
const service = new URLSearchParams(location.search).has("demo") ? demoService() : isSupported() ? realService() : null;
if (service) watchPage(service, { document, window });

void startApp(service, async () => {
  if (await askForKeyboard()) service?.retry();
});
service?.start();
