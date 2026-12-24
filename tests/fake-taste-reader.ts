import type { TasteReader } from "@/lib/db/taste-reader";
import type { TasteVoteRow } from "@/lib/taste/summary";

export class FakeTasteReader implements TasteReader {
  public rows: TasteVoteRow[];
  public calls: number[] = [];
  public errorToThrow: Error | null = null;

  constructor(rows: readonly TasteVoteRow[] = []) {
    this.rows = rows.map((row) => structuredClone(row));
  }

  public async readRecentVotes(days: number): Promise<readonly TasteVoteRow[]> {
    this.calls.push(days);
    if (this.errorToThrow !== null) {
      throw this.errorToThrow;
    }
    return this.rows.map((row) => structuredClone(row));
  }
}
