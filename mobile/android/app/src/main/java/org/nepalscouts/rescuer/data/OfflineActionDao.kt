package org.nepalscouts.rescuer.data

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query

@Dao
interface OfflineActionDao {
    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insert(action: OfflineAction)

    /** Everything that still has to reach the server, however often it failed. */
    @Query("SELECT * FROM offline_actions WHERE state IN ('pending', 'failed') AND (type = 'sos') = :sos ORDER BY capturedAt ASC, rowid ASC LIMIT :limit")
    suspend fun waiting(sos: Boolean, limit: Int): List<OfflineAction>

    @Query("SELECT type FROM offline_actions WHERE state IN ('pending', 'failed') ORDER BY capturedAt ASC, rowid ASC")
    suspend fun waitingTypes(): List<String>

    @Query("SELECT * FROM offline_actions ORDER BY capturedAt DESC LIMIT :limit")
    suspend fun recent(limit: Int): List<OfflineAction>

    @Query("UPDATE offline_actions SET state = 'synced', uploadedAt = :uploadedAt WHERE id = :id")
    suspend fun markSynced(id: String, uploadedAt: Long)

    @Query("UPDATE offline_actions SET state = :state, attempts = attempts + 1 WHERE id = :id AND state != 'synced'")
    suspend fun markNotSent(id: String, state: String)

    @Query("SELECT COUNT(*) FROM offline_actions WHERE state IN ('pending', 'failed')")
    suspend fun pendingCount(): Int

    @Query("SELECT COUNT(*) FROM offline_actions WHERE state = 'rejected'")
    suspend fun rejectedCount(): Int

    @Query("DELETE FROM offline_actions WHERE state = 'synced' AND uploadedAt < :before")
    suspend fun pruneSynced(before: Long)
}
