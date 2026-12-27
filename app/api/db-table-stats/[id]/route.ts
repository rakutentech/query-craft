import { NextRequest, NextResponse } from "next/server";
import { executeQuery, getUserConnectionById } from '@/app/lib/db';
import {
    buildTableCountQuery,
    buildTableInfoQuery,
    escapeSqlStringLiteral,
    mapTableInfoResult,
    TableStats,
} from '@/app/lib/db-metadata';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/lib/auth';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    try {
        const session = await getServerSession(authOptions);
        const userId = process.env.NEXT_PUBLIC_ENABLE_OAUTH === 'true' ? (session?.user?.id || 'anonymous') : 'anonymous';

        const connectionId = parseInt((await params).id, 10);
        if (isNaN(connectionId)) {
            return NextResponse.json({ error: 'Invalid connection ID' }, { status: 400 });
        }

        const { searchParams } = new URL(request.url);
        const tableName = searchParams.get('table');

        if (!tableName) {
            return NextResponse.json(
                { error: 'Table name is required' },
                { status: 400 }
            );
        }

        const connection = await getUserConnectionById(connectionId, userId);
        if (!connection) {
            return NextResponse.json({ error: 'Database connection not found' }, { status: 404 });
        }

        // Get table statistics
        const stats: TableStats = {
            recordCount: null,
            estimatedRows: null,
            dataLength: null,
            indexLength: null,
            createTime: null,
            updateTime: null,
            comment: null
        };

        try {
            // Get record count
            const countResult = await executeQuery(buildTableCountQuery(connection.dbDriver, tableName), connectionId, userId);
            const count = countResult[0]?.count;
            stats.recordCount = (count !== null && count !== undefined) ? Number(count) : null;
        } catch (error) {
            console.warn(`Could not get record count for table ${tableName}:`, error);
            stats.recordCount = null;
        }

        try {
            // Get table information from INFORMATION_SCHEMA / PostgreSQL system catalogs
            const tableInfoResult = await executeQuery(buildTableInfoQuery(connection.dbDriver, tableName), connectionId, userId);
            Object.assign(stats, mapTableInfoResult(tableInfoResult));
        } catch (error) {
            console.warn(`Could not get table info for table ${tableName}:`, error);
        }

        // For MySQL/MariaDB, if UPDATE_TIME is not available, fall back to SHOW TABLE STATUS
        if (connection.dbDriver !== 'postgresql' && !stats.updateTime) {
            try {
                const escapedTable = escapeSqlStringLiteral(tableName, connection.dbDriver);
                const statusResult = await executeQuery(`SHOW TABLE STATUS LIKE '${escapedTable}';`, connectionId, userId);
                if (statusResult.length > 0) {
                    const status = statusResult[0];
                    stats.updateTime = status.Update_time || null;
                    stats.createTime = stats.createTime || status.Create_time || null;
                    stats.dataLength = stats.dataLength || (status.Data_length ? Number(status.Data_length) : null);
                    stats.estimatedRows = stats.estimatedRows || (status.Rows ? Number(status.Rows) : null);
                }
            } catch (error) {
                console.warn(`Could not get table status for table ${tableName}:`, error);
            }
        }

        return NextResponse.json(stats, { status: 200 });
    } catch (error) {
        console.error('Error fetching table statistics:', error);

        return NextResponse.json(
            { error: 'Failed to fetch table statistics', details: (error as Error).message },
            { status: 500 }
        );
    }
}