import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  console.log("🚀 Starting mapping migration...");

  const bundles = await prisma.bundle.findMany();
  
  const activeSupplier = "BROOKSDATA";
  
  console.log(`📡 Active Supplier: ${activeSupplier}`);

  let count = 0;
  for (const bundle of bundles) {
    if (bundle.supplierProductId) {
      await prisma.supplierMapping.upsert({
        where: {
          bundleId_supplierType: {
            bundleId: bundle.id,
            supplierType: activeSupplier
          }
        },
        update: {
          supplierProductId: bundle.supplierProductId,
          supplierPrice: bundle.supplierPrice
        },
        create: {
          bundleId: bundle.id,
          supplierType: activeSupplier,
          supplierProductId: bundle.supplierProductId,
          supplierPrice: bundle.supplierPrice
        }
      });
      count++;
    }
  }

  console.log(`✅ Successfully migrated ${count} bundles to ${activeSupplier} mappings.`);
}

main()
  .catch(e => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
