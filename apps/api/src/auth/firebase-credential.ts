import { cert, getApp, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

export function serviceAccountAuth(credentials: { projectId: string; clientEmail: string; privateKey: string }, appName: string) {
  try {
    return getAuth(getApp(appName));
  } catch (error) {
    if ((error as { code?: string }).code !== "app/no-app") throw error;
    return getAuth(initializeApp({ credential: cert(credentials), projectId: credentials.projectId }, appName));
  }
}
