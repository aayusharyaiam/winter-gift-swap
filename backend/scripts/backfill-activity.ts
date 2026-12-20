import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { pathToFileURL } from 'node:url';

// Restore lookup pointers only. Never copy photo URLs, secrets, or private images.
export async function backfillActivity(db: DynamoDBDocumentClient, table: string, apply: boolean) {
  const fields = ['PK', 'SK', 'lockId', 'matchId', 'userA', 'userB', 'meetupTime', 'direction', 'createdAt', 'reporterId', 'reportedUserId'];
  const names = Object.fromEntries(fields.map((field, index) => ['#f' + index, field]));
  let cursor: Record<string, any> | undefined;
  let candidates = 0;
  let inserted = 0;
  do {
    const page = await db.send(new ScanCommand({ TableName: table, ExclusiveStartKey: cursor,
      ProjectionExpression: Object.keys(names).join(', '), ExpressionAttributeNames: names, ConsistentRead: true }));
    for (const row of page.Items ?? []) {
      const pointers: Record<string, unknown>[] = [];
      if (typeof row.PK === 'string' && row.PK.startsWith('REPORT#') && row.SK === 'META' &&
          typeof row.reporterId === 'string' && typeof row.reportedUserId === 'string') {
        pointers.push({ PK: 'USER#' + row.reporterId, SK: 'REPORTED#' + row.reportedUserId, createdAt: row.createdAt ?? '' },
          { PK: 'USER#' + row.reportedUserId, SK: 'REPORTEDBY#' + row.reporterId, createdAt: row.createdAt ?? '' });
      }
      if (typeof row.PK === 'string' && row.PK.startsWith('LOCK#') && row.SK === 'META' &&
          ['lockId', 'matchId', 'userA', 'userB', 'meetupTime'].every(field => typeof row[field] === 'string')) {
        for (const actor of [row.userA, row.userB]) pointers.push({ PK: 'USER#' + actor, SK: 'MEETUP#' + row.lockId,
          lockId: row.lockId, matchId: row.matchId, meetupTime: row.meetupTime });
      }
      if (typeof row.PK === 'string' && row.PK.startsWith('USER#') && typeof row.SK === 'string' &&
          /^SWIPE#[0-9a-f-]{36}$/i.test(row.SK) && row.direction === 'RIGHT') {
        pointers.push({ PK: 'USER#' + row.SK.slice(6), SK: 'REQUEST#' + row.PK.slice(5),
          status: 'PENDING', createdAt: row.createdAt ?? '' });
      }
      candidates += pointers.length;
      if (apply) for (const Item of pointers) {
        try {
          await db.send(new PutCommand({ TableName: table, Item, ConditionExpression: 'attribute_not_exists(PK)' }));
          inserted++;
        } catch (cause) {
          if (!(cause instanceof Error) || cause.name !== 'ConditionalCheckFailedException') throw cause;
        }
      }
    }
    cursor = page.LastEvaluatedKey;
  } while (cursor);
  return { candidates, inserted, applied: apply };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const index = process.argv.indexOf('--table');
  if (index < 0 || !process.argv[index + 1]) throw new Error('Provide --table TABLE_NAME. Add --apply to insert missing pointers.');
  const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  console.log(JSON.stringify(await backfillActivity(db, process.argv[index + 1], process.argv.includes('--apply'))));
}
