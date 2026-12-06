import { Outlet } from '../types/outlet';
import { isArray, readJsonStrict, withLock, writeJson } from './SafeStore';

const OUTLETS_KEY = '@outlets';

export class OutletService {
  /**
   * All outlets. THROWS if storage cannot be read, so that a failed read is never
   * mistaken for "no outlets" (which used to let a later save wipe the list).
   */
  static async getOutlets(): Promise<Outlet[]> {
    const outlets = await readJsonStrict<Outlet[]>(OUTLETS_KEY, [], isArray);
    return outlets.filter((o) => o && typeof o === 'object');
  }

  static async saveOutlets(outlets: Outlet[]): Promise<void> {
    try {
      await writeJson(OUTLETS_KEY, outlets);
    } catch (error) {
      console.error('Save Outlets Error:', error);
      throw error;
    }
  }

  static async addOutlet(outlet: Omit<Outlet, 'id' | 'createdAt' | 'updatedAt'>): Promise<Outlet> {
    return withLock(OUTLETS_KEY, async () => {
      const outlets = await this.getOutlets();
      let id = Date.now().toString();
      while (outlets.some((o) => o.id === id)) {
        id = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
      }
      const now = new Date().toISOString();
      const newOutlet: Outlet = {
        ...outlet,
        id,
        createdAt: now,
        updatedAt: now,
      };
      outlets.push(newOutlet);
      await this.saveOutlets(outlets);
      return newOutlet;
    });
  }

  static async updateOutlet(id: string, outlet: Partial<Outlet>): Promise<void> {
    await withLock(OUTLETS_KEY, async () => {
      const outlets = await this.getOutlets();
      const index = outlets.findIndex((o) => o.id === id);
      if (index === -1) {
        throw new Error('Outlet not found');
      }
      outlets[index] = {
        ...outlets[index],
        ...outlet,
        id,
        updatedAt: new Date().toISOString(),
      };
      await this.saveOutlets(outlets);
    });
  }

  static async deleteOutlet(id: string): Promise<void> {
    await withLock(OUTLETS_KEY, async () => {
      const outlets = await this.getOutlets();
      await this.saveOutlets(outlets.filter((o) => o.id !== id));
    });
  }

  static async getOutletById(id: string): Promise<Outlet | null> {
    const outlets = await this.getOutlets();
    return outlets.find((o) => o.id === id) || null;
  }
}
