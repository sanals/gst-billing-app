import { Product } from '../types/product';
import { isArray, readJsonStrict, withLock, writeJson } from './SafeStore';

const PRODUCTS_KEY = '@products';

export class StorageService {
  static async saveProducts(products: Product[]): Promise<void> {
    try {
      await writeJson(PRODUCTS_KEY, products);
    } catch (error) {
      console.error('Save Products Error:', error);
      throw error;
    }
  }

  /**
   * All products. THROWS if storage cannot be read, so that a failed read is never
   * mistaken for "no products" (which used to let a later save wipe the list).
   */
  static async getProducts(): Promise<Product[]> {
    const products = await readJsonStrict<Product[]>(PRODUCTS_KEY, [], isArray);
    return products.filter((p) => p && typeof p === 'object');
  }

  /**
   * Read, change and write back the product list as one step. Every change to the
   * list must go through here so two changes cannot overwrite each other.
   * `change` may edit the array in place or return a new one.
   */
  static async updateProducts(
    change: (products: Product[]) => Product[] | void
  ): Promise<Product[]> {
    return withLock(PRODUCTS_KEY, async () => {
      const products = await this.getProducts();
      const result = change(products) || products;
      await this.saveProducts(result);
      return result;
    });
  }

  static async addProduct(product: Product): Promise<void> {
    await this.updateProducts((products) => {
      if (products.some((p) => p.id === product.id)) {
        throw new Error('A product with this id already exists');
      }
      products.push(product);
    });
  }

  static async updateProduct(updatedProduct: Product): Promise<void> {
    await this.updateProducts((products) => {
      const index = products.findIndex((p) => p.id === updatedProduct.id);
      if (index === -1) {
        throw new Error('Product not found');
      }
      products[index] = updatedProduct;
    });
  }

  static async deleteProduct(productId: string): Promise<void> {
    await this.updateProducts((products) => products.filter((p) => p.id !== productId));
  }
}
