export type Bytes = Uint8Array<ArrayBuffer>;

/** A key value, see docs/akko-3061s-he-protocol.md section 5. */
export type KeyValue = [number, number, number, number];
export type Layer = KeyValue[];

/** [index, label, x, y, width, height] */
export type ModelKey = [number, string, ...number[]];

export interface Model {
  id: number;
  name: string;
  matrix: Layer;
  fn: Layer;
  keys: ModelKey[];
}

export type MacroEvent =
  | { type: "keyboard" | "mouse_button"; action: "down" | "up"; value: number }
  | { type: "mouse_move"; dx: number; dy: number }
  | { type: "delay"; value: number };

export interface Macro {
  repeat: number;
  events: MacroEvent[];
}

export interface LightInput {
  code: number;
  speed?: number;
  value?: number;
  option?: number;
  rgb?: number;
  dazzle?: boolean;
}

export interface Light extends Required<LightInput> {
  type: string | null;
}

export type TravelOption = "normal" | "dks" | "mt" | "tgl_hold" | "tgl_dots" | "gamepadKey" | "snap";

/** Units are those of the official app, see encodeTravel. */
export interface TravelPoints {
  fire?: boolean;
  travel?: number;
  liftTravel?: number;
  firePressTravel?: number;
  fireLiftTravel?: number;
  deadZoneTravel?: number;
}

export interface Curve {
  option: "gamepadKey";
  depth: number[];
  analog: number[];
}

export type KeyTravel = TravelPoints & (
  | { option: "normal" | "tgl_hold" | "tgl_dots" }
  | { option: "dks"; dynamicTravel: number; triggerModes: number[] }
  | { option: "mt"; mt_time?: number }
  | { option: "snap"; bind: number }
);

export type TravelSpec = KeyTravel | (TravelPoints & Curve);

export interface Rate {
  code: number;
  hz: number | null;
}

export type OptionName = "winLock" | "wasdSwap" | "ledOff";
export type Options = Record<OptionName, boolean> & { raw: number[] };

export interface Mode {
  mode: string | null;
  keyboardDisable: boolean;
  gamepadEnable: boolean;
}

export interface FastPair {
  on: boolean;
  index: number;
}

/** Feature report channel. Payloads never include the report ID and are always 64 bytes. */
export interface FeatureDevice {
  setFeature(payload: Bytes): Promise<void>;
  getFeature(): Promise<Bytes>;
  close(): Promise<void>;
}
