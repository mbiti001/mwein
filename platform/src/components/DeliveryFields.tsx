"use client";

import { DELIVERY_MODES, DELIVERY_PLACES, deliveryModeLabels, deliveryPlaceLabels } from "@/lib/anc-episodes";

/** Mode, place and births of a delivery: the same fields wherever a delivery is recorded. */
export function DeliveryFields({ note }: { note?: string }) {
  return <fieldset className="ancDeliveryFields"><legend>Delivery</legend>
    <label>Mode of delivery *<select name="deliveryMode" required defaultValue=""><option value="" disabled>Select mode</option>{DELIVERY_MODES.map(item => <option key={item} value={item}>{deliveryModeLabels[item]}</option>)}</select></label>
    <label>Place of delivery *<select name="deliveryPlace" required defaultValue=""><option value="" disabled>Select place</option>{DELIVERY_PLACES.map(item => <option key={item} value={item}>{deliveryPlaceLabels[item]}</option>)}</select></label>
    <label>Live births *<input type="number" name="liveBirths" required min={0} max={10} step={1} defaultValue={1} inputMode="numeric" /></label>
    <label>Stillbirths *<input type="number" name="stillbirths" required min={0} max={10} step={1} defaultValue={0} inputMode="numeric" /></label>
    {note && <small>{note}</small>}
  </fieldset>;
}

/** The delivery details from a form holding DeliveryFields. */
export function deliveryFromForm(form: FormData) {
  return {
    mode: form.get("deliveryMode"), place: form.get("deliveryPlace"),
    liveBirths: Number(form.get("liveBirths")), stillbirths: Number(form.get("stillbirths")),
  };
}
