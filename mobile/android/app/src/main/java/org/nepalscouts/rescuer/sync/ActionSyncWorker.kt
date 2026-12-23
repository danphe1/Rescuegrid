package org.nepalscouts.rescuer.sync

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters

class ActionSyncWorker(appContext: Context, params: WorkerParameters) : CoroutineWorker(appContext, params) {
    override suspend fun doWork(): Result = if (ActionSync.flush(applicationContext)) Result.success() else Result.retry()
}
