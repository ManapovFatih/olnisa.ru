const axios = require('axios');
const { JSDOM } = require('jsdom');
const fs = require('fs-extra');
const path = require('path');
const sharp = require('sharp');
const uuid = require('uuid');
const { Sequelize } = require('sequelize');
const sequelize = require('./config'); // Предполагается, что у вас есть файл конфигурации

// Добавляем нормализацию URL
const baseUrl = "https://olnisa.ru/manufacturers/".endsWith('/') ? "https://olnisa.ru/manufacturers/".slice(0, -1) : "https://olnisa.ru/manufacturers/";

// Улучшенная функция для получения HTML
async function HtmlData(url) {
  try {
    const response = await axios.get(url, {
      timeout: 10000,
      validateStatus: function (status) {
        return status < 500;
      },
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
      }
    });

    if (response.status === 404) {
      console.log(`Страница не найдена (404): ${url}`);
      return null;
    }

    return response.data;
  } catch (error) {
    if (error.code === 'ECONNABORTED') {
      console.error(`Таймаут запроса: ${url}`);
    } else {
      console.error(`Ошибка при запросе ${url}:`, error.message);
    }
    return null;
  }
}

// Улучшенная функция загрузки изображений
async function downloadImage(url, folder) {
  try {
    // Проверяем, является ли URL валидным
    if (!url || typeof url !== 'string' || !url.startsWith('http')) {
      console.error(`Некорректный URL изображения: ${url}`);
      return null;
    }

    const response = await axios({
      url,
      method: 'GET',
      responseType: 'arraybuffer',
      timeout: 10000
    });

    // Создаем папки, если они не существуют
    await fs.ensureDir(`./files/${folder}`);
    await fs.ensureDir(`./files/${folder}/mini`);

    let fileName = uuid.v4() + ".webp";
    const filepath = `./files/${folder}/${fileName}`;

    // Обрабатываем изображение
    await sharp(response.data)
      .webp()
      .toFile(filepath);

    if (folder !== 'category') {
      await sharp(response.data)
        .resize({ width: 350 })
        .webp()
        .toFile(`./files/${folder}/mini/${fileName}`);
    }
    return fileName;
  } catch (error) {
    console.error(`Ошибка при скачивании изображения ${url}:`, error.message);
    return null;
  }
}

// Функция получения брендов
async function getBrands(url) {
  try {
    const html = await HtmlData(url);
    if (!html) return [];

    const dom = new JSDOM(html);
    const document = dom.window.document;
    const brands = [];

    const brandElements = document.querySelectorAll('.brand-list.pag a.col-manufacturers');

    for (const brandElement of brandElements) {
      const brandName = brandElement.textContent.trim();
      const relativeLink = brandElement.getAttribute('href');
      const absoluteLink = new URL(relativeLink, url).href;

      brands.push({
        title: brandName,
        link: absoluteLink
      });
    }

    return brands;
  } catch (error) {
    console.error('Произошла ошибка при получении категорий:', error);
    return [];
  }
}

// Функция получения количества страниц
async function getPage(url) {
  try {
    const html = await HtmlData(url);
    if (!html) return 1;

    const dom = new JSDOM(html);
    const document = dom.window.document;
    const pageNumbers = [];

    const paginationLinks = document.querySelectorAll('.pag a.page_link');
    for (const link of paginationLinks) {
      const text = link.textContent.trim();
      const number = parseInt(text, 10);
      if (!isNaN(number)) {
        pageNumbers.push(number);
      }
    }

    const currentPageElement = document.querySelector('.pag .current');
    if (currentPageElement) {
      const currentPage = parseInt(currentPageElement.textContent.trim(), 10);
      if (!isNaN(currentPage)) {
        pageNumbers.push(currentPage);
      }
    }

    return pageNumbers.length > 0 ? Math.max(...pageNumbers) : 1;
  } catch (error) {
    console.error('Произошла ошибка при получении количества страниц:', error);
    return 1;
  }
}

// Функция получения продуктов
async function getProducts(url) {
  try {
    if (!url || typeof url !== 'string') {
      console.error('Неверный URL:', url);
      return [];
    }

    const normalizedUrl = url.endsWith('/') ? url : `${url}/`;
    const html = await HtmlData(normalizedUrl);

    if (!html) {
      console.log(`Страница не найдена или пустой ответ: ${normalizedUrl}`);
      return [];
    }

    const dom = new JSDOM(html);
    const document = dom.window.document;
    const products = [];

    const productElements = document.querySelectorAll('.catalog-items-grid a.catalog-item');

    for (const productElement of productElements) {
      try {
        const productName = productElement.querySelector('.title')?.textContent?.trim() || 'Без названия';
        const relativeLink = productElement.getAttribute('href');

        if (!relativeLink) {
          console.warn('Товар без ссылки:', productName);
          continue;
        }

        let absoluteLink;
        try {
          absoluteLink = new URL(relativeLink, normalizedUrl).href;
        } catch (e) {
          console.warn('Ошибка создания URL для товара:', productName, e);
          continue;
        }

        let imageUrl = null;
        const metaImage = productElement.querySelector('meta[itemprop="image"]');
        if (metaImage) {
          imageUrl = metaImage.getAttribute('content');
        }

        if (!imageUrl) {
          const imageDiv = productElement.querySelector('.catalog-item-image');
          if (imageDiv) {
            const style = imageDiv.getAttribute('style');
            const match = style?.match(/url\(['"]?(.*?)['"]?\)/);
            imageUrl = match ? match[1] : null;
          }
        }

        if (imageUrl) {
          try {
            imageUrl = new URL(imageUrl, normalizedUrl).href;
          } catch (e) {
            console.warn('Ошибка преобразования URL изображения:', imageUrl);
            imageUrl = null;
          }
        }

        // Пропускаем заглушки изображений
        if (imageUrl && imageUrl.includes('zaglushka-max.svg')) {
          imageUrl = null;
        }

        products.push({
          name: productName,
          link: absoluteLink,
          imageUrl: imageUrl
        });

      } catch (productError) {
        console.error('Ошибка обработки товара:', productError);
        continue;
      }
    }

    return products;
  } catch (error) {
    console.error('Критическая ошибка при получении товаров:', error);
    return [];
  }
}

// Функция получения деталей продукта
async function getProduct(url) {
  try {
    const html = await HtmlData(url);
    if (!html) return null;

    const dom = new JSDOM(html);
    const document = dom.window.document;

    const getParam = (paramName) => {
      const titles = document.querySelectorAll('.catalog-detail-mini-params-grid .title');
      for (const title of titles) {
        if (title.textContent.trim() === paramName) {
          return title.nextElementSibling?.textContent?.trim() || null;
        }
      }
      return null;
    };

    const articul = getParam('Артикул');
    const brand = getParam('Производитель') ||
      document.querySelector('a[itemprop="brand"] span')?.textContent?.trim() ||
      null;

    const breadcrumbs = document.querySelectorAll('.breadCrumbs li[itemprop="itemListElement"]');
    let categoryPath = [];

    if (breadcrumbs.length > 0) {
      categoryPath = Array.from(breadcrumbs)
        .map(item => item.querySelector('span[itemprop="name"]')?.textContent?.trim())
        .filter(Boolean);
    }

    let category = null;
    let subcategory = null;

    if (categoryPath.length >= 4) {
      const relevantPath = categoryPath.slice(3);
      if (relevantPath.length >= 1) {
        category = relevantPath[0];
        if (relevantPath.length >= 2) {
          subcategory = relevantPath[1];
        }
      }
    }

    const descriptionElement = document.querySelector('div[itemprop="description"]');
    let description = null;
    if (descriptionElement) {
      description = Array.from(descriptionElement.querySelectorAll('p'))
        .map(p => p.textContent.trim())
        .filter(text => text.length > 0)
        .join('\n\n') || null;
    }

    return {
      articul: articul || 'Не указан',
      brand: brand || 'Не указан',
      category: category || null,
      subcategory: subcategory || null,
      categoryPath: categoryPath.length > 0 ? categoryPath : null,
      description: description,
      sourceUrl: url
    };

  } catch (error) {
    console.error(`Ошибка при обработке продукта ${url}:`, error);
    return null;
  }
}

// Основная функция
const main = async () => {
  const brandId = 23;

  try {
    // Создаем папку для файлов
    await fs.ensureDir('./files');
    await fs.ensureDir('./files/products');
    await fs.ensureDir('./files/products/mini');

    const brands = await getBrands(baseUrl);
    console.log('Найдено компаний:', brands.length);

    // Создаем массив для хранения промисов
    const promises = [];

    for (const brand of brands) {
      console.log(`Обработка компании: ${brand.title}`);

      // Добавляем в очередь обработки
      promises.push(async () => {
        try {
          const maxPage = await getPage(brand.link);
          console.log(`Компания "${brand.title}": всего страниц ${maxPage}`);

          for (let currentPage = 1; currentPage <= maxPage; currentPage++) {
            const pageUrl = currentPage > 1
              ? `${brand.link}/page-${currentPage}/`
              : `${brand.link}/`;

            console.log(`Обработка страницы ${currentPage}/${maxPage}: ${pageUrl}`);

            const products = await getProducts(pageUrl);
            if (!products || products.length === 0) {
              console.log(`На странице ${currentPage} нет товаров`);
              continue;
            }

            console.log(`Найдено товаров: ${products.length}`);

            for (const product of products) {
              try {
                const detail = await getProduct(product.link);
                let fileName = null;
                if (detail) {
                  if (!detail.category) {
                    console.log(`Пропуск продукта "${product.name}" - нет категории`);
                    continue;
                  }

                  if (product.imageUrl) {
                    fileName = await downloadImage(product.imageUrl, 'products');
                  }

                  // Запускаем транзакцию
                  try {
                    await sequelize.transaction(async (t) => {
                      // 1. Проверяем или создаем категорию
                      let categoryInfo = await sequelize.query(
                        `SELECT * FROM categories WHERE title = :title AND "brandId" = ${brandId}`,
                        {
                          replacements: { title: detail.category },
                          type: Sequelize.QueryTypes.SELECT,
                          transaction: t,
                        }
                      );

                      let categoryId;

                      if (!categoryInfo || categoryInfo.length === 0) {
                        const [newCategory] = await sequelize.query(
                          `INSERT INTO categories (title, "brandId") VALUES (:title, ${brandId}) RETURNING *`,
                          {
                            replacements: { title: detail.category },
                            type: Sequelize.QueryTypes.INSERT,
                            transaction: t,
                          }
                        );
                        categoryInfo = newCategory[0];
                        categoryId = categoryInfo.id;
                      } else {
                        categoryId = categoryInfo[0].id;
                      }

                      // 2. Проверяем или создаем подкатегорию (если есть)
                      let subcategoryId = null;
                      if (detail.subcategory && categoryId) {
                        let subcategoryInfo = await sequelize.query(
                          `SELECT * FROM categories WHERE title = :title AND parent = :parent AND "brandId" = ${brandId}`,
                          {
                            replacements: {
                              title: detail.subcategory,
                              parent: String(categoryId),
                            },
                            type: Sequelize.QueryTypes.SELECT,
                            transaction: t,
                          }
                        );

                        if (!subcategoryInfo || subcategoryInfo.length === 0) {
                          const [newSubcategory] = await sequelize.query(
                            `INSERT INTO categories (title, parent, "brandId") VALUES (:title, :parent, ${brandId}) RETURNING *`,
                            {
                              replacements: {
                                title: detail.subcategory,
                                parent: String(categoryId),
                              },
                              type: Sequelize.QueryTypes.INSERT,
                              transaction: t,
                            }
                          );
                          subcategoryId = newSubcategory[0].id;
                        } else {
                          subcategoryId = subcategoryInfo[0].id;
                        }
                      }

                      // Используем подкатегорию, если она есть
                      const finalCategoryId = subcategoryId ? subcategoryId : categoryId;

                      // 3. Проверяем или создаем товар
                      let productInfo = await sequelize.query(
                        `SELECT * FROM products WHERE code = :code AND "categoryId" = :category AND "brandId" = ${brandId}`,
                        {
                          replacements: {
                            code: detail.articul,
                            category: finalCategoryId,
                          },
                          type: Sequelize.QueryTypes.SELECT,
                          transaction: t,
                        }
                      );

                      if (!productInfo || productInfo.length === 0) {
                        const productData = {
                          title: product?.name ?? null,
                          code: detail?.articul ?? null,
                          description: detail?.description ?? null,
                          category: finalCategoryId,
                        };

                        const [newProduct] = await sequelize.query(
                          `INSERT INTO products (title, code, description, "categoryId", "brandId", "createdAt", "updatedAt") VALUES (:title, :code, :description, :category, ${brandId}, NOW(), NOW()) RETURNING *`,
                          {
                            replacements: productData,
                            type: Sequelize.QueryTypes.INSERT,
                            transaction: t,
                          }
                        );

                        const productId = newProduct[0].id;

                        // 4. Сохраняем изображение товара (если есть)
                        if (fileName) {
                          const mediaInfo = await sequelize.query(
                            `SELECT * FROM "mediaProducts" WHERE "productId" = :product AND "brandId" = ${brandId}`,
                            {
                              replacements: { product: productId },
                              type: Sequelize.QueryTypes.SELECT,
                              transaction: t,
                            }
                          );

                          if (!mediaInfo || mediaInfo.length === 0) {
                            await sequelize.query(
                              `INSERT INTO "mediaProducts" (media, "productId", "brandId", "createdAt", "updatedAt") VALUES (:media, :product, ${brandId}, NOW(), NOW())`,
                              {
                                replacements: {
                                  media: fileName,
                                  product: productId,
                                },
                                type: Sequelize.QueryTypes.INSERT,
                                transaction: t,
                              }
                            );
                          }
                        }

                        // 5. Сохраняем производителя как параметр (если есть)
                        if (detail.brand && productId) {
                          let paramInfo = await sequelize.query(
                            `SELECT * FROM params WHERE title = :title AND "brandId" = ${brandId}`,
                            {
                              replacements: { title: detail.brand },
                              type: Sequelize.QueryTypes.SELECT,
                              transaction: t,
                            }
                          );

                          if (!paramInfo || paramInfo.length === 0) {
                            const [newParam] = await sequelize.query(
                              `INSERT INTO params (title, "brandId") VALUES (:title, ${brandId}) RETURNING *`,
                              {
                                replacements: { title: detail.brand },
                                type: Sequelize.QueryTypes.INSERT,
                                transaction: t,
                              }
                            );
                            const paramId = newParam[0].id;

                            await sequelize.query(
                              `INSERT INTO "relationParams" ("paramId", "productId") VALUES (:param, :product)`,
                              {
                                replacements: {
                                  param: paramId,
                                  product: productId,
                                },
                                type: Sequelize.QueryTypes.INSERT,
                                transaction: t,
                              }
                            );
                          } else {
                            const paramId = paramInfo[0].id;

                            const relationCheck = await sequelize.query(
                              `SELECT * FROM "relationParams" WHERE "paramId" = :param AND "productId" = :product`,
                              {
                                replacements: {
                                  param: paramId,
                                  product: productId,
                                },
                                type: Sequelize.QueryTypes.SELECT,
                                transaction: t,
                              }
                            );

                            if (!relationCheck || relationCheck.length === 0) {
                              await sequelize.query(
                                `INSERT INTO "relationParams" ("paramId", "productId") VALUES (:param, :product)`,
                                {
                                  replacements: {
                                    param: paramId,
                                    product: productId,
                                  },
                                  type: Sequelize.QueryTypes.INSERT,
                                  transaction: t,
                                }
                              );
                            }
                          }
                        }
                      }
                    });
                  } catch (txError) {
                    console.error('Ошибка в транзакции:', txError.message);
                  }
                }
              } catch (productError) {
                console.error(`Ошибка обработки товара ${product.link}:`, productError);
              }

              // Задержка между запросами
              await new Promise(resolve => setTimeout(resolve, 500));
            }
          }
        } catch (error) {
          console.error(`Ошибка обработки компании ${brand.title}:`, error);
        }
      });
    }

    // Обрабатываем очередь с ограничением параллелизма
    const BATCH_SIZE = 3;
    for (let i = 0; i < promises.length; i += BATCH_SIZE) {
      const batch = promises.slice(i, i + BATCH_SIZE);
      await Promise.all(batch.map(fn => fn()));
    }

    console.log('Скрапинг завершен!');
  } catch (err) {
    console.error('Критическая ошибка:', err);
  }
};

// Запуск
main().catch(console.error);