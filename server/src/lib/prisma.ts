import "./env.js";
import { PrismaClient } from "@prisma/client";

export const prisma = new PrismaClient();

/** Búsqueda de texto sin distinguir mayúsculas (PostgreSQL) */
export const textSearch = (value: string) => ({ contains: value, mode: "insensitive" as const });
