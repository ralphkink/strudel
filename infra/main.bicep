// Azure resources of Strudel Studio, deployed into the project's resource group (rg-strudel)
// by .github/workflows/deploy.yml with the repository's deployment identity.

@description('Region of the Static Web App resource.')
param location string

@description('Region of the Cosmos DB account.')
param cosmosLocation string = location

@description('Use the Cosmos DB free tier (one account per subscription). Cannot be changed after creation.')
param cosmosFreeTier bool = true

var tags = {
  project: 'ralphkink/strudel'
}

resource site 'Microsoft.Web/staticSites@2023-12-01' = {
  name: 'swa-strudel'
  location: location
  sku: {
    name: 'Free'
    tier: 'Free'
  }
  tags: tags
  properties: {
    allowConfigFileUpdates: true
  }
}

// Globally unique, stable per resource group.
var cosmosName = 'cosmos-strudel-${uniqueString(resourceGroup().id)}'

resource cosmos 'Microsoft.DocumentDB/databaseAccounts@2024-11-15' = {
  name: cosmosName
  location: cosmosLocation
  kind: 'GlobalDocumentDB'
  tags: tags
  properties: {
    databaseAccountOfferType: 'Standard'
    enableFreeTier: cosmosFreeTier
    // Hard cap at the free-tier allowance, so the account cannot incur throughput charges.
    capacity: {
      totalThroughputLimit: 1000
    }
    consistencyPolicy: {
      defaultConsistencyLevel: 'Session'
    }
    locations: [
      {
        locationName: cosmosLocation
        failoverPriority: 0
        isZoneRedundant: false
      }
    ]
    minimalTlsVersion: 'Tls12'
    publicNetworkAccess: 'Enabled'
    // Managed functions of Static Web Apps cannot use managed identities, so the API uses a key.
    disableLocalAuth: false
    disableKeyBasedMetadataWriteAccess: true
  }
}

resource database 'Microsoft.DocumentDB/databaseAccounts/sqlDatabases@2024-11-15' = {
  parent: cosmos
  name: 'strudel'
  properties: {
    resource: {
      id: 'strudel'
    }
    options: {
      throughput: 400
    }
  }
}

resource items 'Microsoft.DocumentDB/databaseAccounts/sqlDatabases/containers@2024-11-15' = {
  parent: database
  name: 'items'
  properties: {
    resource: {
      id: 'items'
      partitionKey: {
        paths: ['/ownerId']
        kind: 'Hash'
        version: 2
      }
      indexingPolicy: {
        indexingMode: 'consistent'
        automatic: true
        includedPaths: [
          {
            path: '/*'
          }
        ]
        excludedPaths: [
          {
            path: '/code/?'
          }
          {
            path: '/description/?'
          }
          {
            path: '/"_etag"/?'
          }
        ]
      }
    }
  }
}

output host string = site.properties.defaultHostname
output cosmosAccount string = cosmos.name
output cosmosEndpoint string = cosmos.properties.documentEndpoint
output cosmosDatabase string = database.name
output cosmosContainer string = items.name
