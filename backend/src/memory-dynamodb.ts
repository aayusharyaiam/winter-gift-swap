import { DeleteCommand, GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

type Item = Record<string, any>;
type Input = { Key: Item; Item: Item; ConditionExpression?: string; UpdateExpression?: string; ExpressionAttributeNames?: Record<string, string>; ExpressionAttributeValues?: Item };
const failure = (name: string) => Object.assign(new Error(name), { name });

/** Test-only table covering the expression subset this backend uses. Unsupported syntax throws instead of passing silently. */
export class MemoryTable {
  items = new Map<string, Item>();
  #key = (key: Item) => key.PK + '|' + key.SK;
  put(item: Item) { this.items.set(this.#key(item), structuredClone(item)); }
  get(PK: string, SK: string) { return this.items.get(PK + '|' + SK); }

  #read(item: Item | undefined, path: string, names: Record<string, string> = {}) {
    return path.trim().split('.').reduce<any>((value, part) => value?.[names[part] ?? part], item);
  }

  #matches(input: Input) {
    const item = this.items.get(this.#key(input.Key ?? input.Item));
    const test = (term: string) => {
      const exists = /^attribute_(not_)?exists\(([\w#.]+)\)$/.exec(term);
      if (exists) return (this.#read(item, exists[2], input.ExpressionAttributeNames) === undefined) === Boolean(exists[1]);
      const compare = /^([\w#.]+) (=|<>|>) (:\w+)$/.exec(term);
      if (!compare) throw new Error('Unsupported condition: ' + term);
      const value = this.#read(item, compare[1], input.ExpressionAttributeNames);
      const expected = input.ExpressionAttributeValues![compare[3]];
      return compare[2] === '=' ? value === expected : compare[2] === '>' ? value !== undefined && value > expected : value !== expected;
    };
    return !input.ConditionExpression || input.ConditionExpression.split(' OR ').some(part => part.split(' AND ').every(term => test(term.trim())));
  }

  #update(input: Input) {
    const item = structuredClone(this.items.get(this.#key(input.Key)) ?? { ...input.Key });
    const names = input.ExpressionAttributeNames ?? {}, values = input.ExpressionAttributeValues ?? {};
    for (const [, action, body] of input.UpdateExpression!.matchAll(/(SET|REMOVE|ADD) (.+?)(?= (?:SET|REMOVE|ADD) |$)/g)) {
      for (const part of body.split(/,(?![^(]*\))/)) {
        if (action === 'REMOVE') { delete item[names[part.trim()] ?? part.trim()]; continue; }
        const [, path, expression] = (action === 'ADD' ? /^\s*([\w#]+) (:\w+)$/ : /^\s*([\w#]+) = (.+)$/).exec(part) ?? [];
        if (!path) throw new Error('Unsupported update: ' + part);
        const name = names[path] ?? path;
        const fallback = /^if_not_exists\([\w#]+, (:\w+)\)$/.exec(expression);
        const value = values[fallback?.[1] ?? expression];
        if (value === undefined) throw new Error('Unsupported value: ' + expression);
        item[name] = action === 'ADD' ? (item[name] ?? 0) + value : fallback ? item[name] ?? value : value;
      }
    }
    this.put(item);
    return item;
  }

  send = async (command: any): Promise<any> => {
    const input = command.input;
    if (command instanceof GetCommand) return { Item: structuredClone(this.items.get(this.#key(input.Key!))) };
    if (command instanceof QueryCommand) {
      const values = input.ExpressionAttributeValues!;
      const [pk, prefix] = [values[':pk'] ?? values[':match'], values[':prefix']];
      if (input.IndexName || !pk || (!prefix && !values[':start'])) throw new Error('Unsupported query');
      const rows = [...this.items.values()].filter(item => item.PK === pk && (prefix ? item.SK.startsWith(prefix) : item.SK >= values[':start'] && item.SK <= values[':end'])
        && (!input.ExclusiveStartKey || item.SK > input.ExclusiveStartKey.SK)).sort((a, b) => a.SK < b.SK ? -1 : 1);
      if (input.ScanIndexForward === false) rows.reverse();
      return { Items: structuredClone(rows.slice(0, input.Limit)) };
    }
    if (command instanceof TransactWriteCommand) {
      const writes = input.TransactItems!.map((write: Item) => Object.entries(write)[0] as [string, Input]);
      if (!writes.every(([, write]: [string, Input]) => this.#matches(write))) throw failure('TransactionCanceledException');
      for (const [type, write] of writes) {
        if (type === 'Put') this.put(write.Item);
        else if (type === 'Update') this.#update(write);
        else if (type === 'Delete') this.items.delete(this.#key(write.Key));
      }
      return {};
    }
    if (!this.#matches(input)) throw failure('ConditionalCheckFailedException');
    if (command instanceof PutCommand) this.put(input.Item!);
    else if (command instanceof DeleteCommand) this.items.delete(this.#key(input.Key!));
    else if (command instanceof UpdateCommand) return { Attributes: this.#update(input as Input) };
    else throw new Error('Unsupported command');
    return {};
  };
}
