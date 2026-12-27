import { NextRequest, NextResponse } from "next/server";
import { executeQuery, getUserConnectionById } from '@/app/lib/db';
import { buildTableFieldsQuery, mapTableFieldsResult } from '@/app/lib/db-metadata';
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

        const query = buildTableFieldsQuery(connection.dbDriver, tableName);
        const result = await executeQuery(query, connectionId, userId);
        const fields = mapTableFieldsResult(result);

        return NextResponse.json(fields, { status: 200 });
    } catch (error) {
        console.error('Error fetching table fields:', error);

        return NextResponse.json(
            { error: 'Failed to fetch table fields', details: (error as Error).message },
            { status: 500 }
        );
    }
}