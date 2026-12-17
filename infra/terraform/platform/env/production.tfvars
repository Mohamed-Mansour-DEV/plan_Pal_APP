# Starting size for a small controlled launch, not a certified capacity (DC-049).
environment = "production"
# The owner's release decision. While false the address serves nothing.
public_access       = false
api_cpu             = 512
api_memory          = 1024
api_min_tasks       = 2
api_max_tasks       = 6
db_instance_class   = "db.t4g.medium"
db_storage_gb       = 50
db_max_storage_gb   = 200
high_availability   = true
cache_node_type     = "cache.t4g.micro"
deletion_protection = true
