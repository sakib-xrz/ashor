import { z } from "zod";

const email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.")).pipe(z.string().max(200));

export const registerBody = z.object({
  email,
  name: z.string().trim().min(1, "Enter your name.").max(100),
  password: z.string().min(8, "Use at least 8 characters.").max(200),
});

export const loginBody = z.object({
  email,
  password: z.string().min(1, "Enter your password.").max(200),
});
