import { AsyncTask, CronJob } from "toad-scheduler"
import { sendScheduledNotifications } from "@/server/lib/notifications"
import { dailyUpdate } from "./dailyUpdate"
import { dailyCleanup, uploadWeekImagesWithoutTgId } from "./maintenance"

export const intervaljobs = []

export const cronjobs = [
  new CronJob(
    { cronExpression: "* * * * *" }, // each minute
    new AsyncTask(
      "Send pending scheduled messages",
      sendScheduledNotifications,
    ),
    {
      preventOverrun: true,
    },
  ),
  new CronJob(
    { cronExpression: "0 0 * * *" }, // 0 am
    new AsyncTask("Daily cleanup", dailyCleanup),
    {
      preventOverrun: true,
    },
  ),
  new CronJob(
    { cronExpression: "0 2 * * *" }, // 2 am
    new AsyncTask(
      "Daily week update and notifications scheduling",
      dailyUpdate,
    ),
    {
      preventOverrun: true,
    },
  ),
  new CronJob(
    { cronExpression: "0 4 * * *" }, // 4 am
    new AsyncTask(
      "Image preupload for week images without tgId",
      uploadWeekImagesWithoutTgId,
    ),
    {
      preventOverrun: true,
    },
  ),
]
