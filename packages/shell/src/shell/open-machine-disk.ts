import { createSignal } from "solid-js";

const [requests, setRequests] = createSignal(0);

/** Cuántas veces se pidió abrir el disco de «Máquinas» desde otro lugar. */
export const machineDiskRequests = requests;

/** Abre «Máquinas» en Disco, donde se libera espacio. */
export const openMachineDisk = () => { setRequests((n) => n + 1); };
