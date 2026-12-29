import type { TimeOfDay } from "./mapStyle";

/** The cars there are for the Default map style, in the order Settings shows them. Every other style has a car of its own (see mapLooks.ts). */
export type MapCar = "brava" | "shuttle";
export const MAP_CARS: readonly { id: MapCar; name: string }[] = [{ id: "brava", name: "Brava" }, { id: "shuttle", name: "Space shuttle" }];

export const MAP_CAR_KEY = "brava-map-car";
export const isMapCar = (value: unknown): value is MapCar => MAP_CARS.some(car => car.id === value);

/** What the car on the map goes by: which one it is, and the time of day the map is lit for. */
export interface ShownCar { car: MapCar; period: TimeOfDay }
